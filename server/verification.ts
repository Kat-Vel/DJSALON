import {
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";
import { performance } from "node:perf_hooks";

export type VerificationChannel = "sms" | "email";

const emailAddressPattern =
  /^(?=.{1,64}@)[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

export class VerificationError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "VerificationError";
  }
}

export function normalizePhoneContact(value: unknown): string {
  if (typeof value !== "string") {
    throw new VerificationError(400, "Enter a valid Philippine mobile number.");
  }
  const digits = value.trim().replace(/\D/g, "");
  if (/^09\d{9}$/.test(digits)) return `+63${digits.slice(1)}`;
  if (/^639\d{9}$/.test(digits)) return `+${digits}`;
  throw new VerificationError(
    400,
    "Enter a valid Philippine mobile number (09XXXXXXXXX or +639XXXXXXXXX).",
  );
}

export function normalizeEmailContact(value: unknown): string {
  const emailAddressError =
    "Enter a valid email address (for example, name@example.com).";
  if (typeof value !== "string") {
    throw new VerificationError(400, emailAddressError);
  }
  const email = value.trim();
  if (email.length > 254 || !emailAddressPattern.test(email)) {
    throw new VerificationError(400, emailAddressError);
  }
  return email.toLowerCase();
}

export function normalizeContact(
  channel: VerificationChannel,
  value: unknown,
): string {
  return channel === "sms"
    ? normalizePhoneContact(value)
    : normalizeEmailContact(value);
}

type Challenge = {
  channel: VerificationChannel;
  contact: string;
  codeHash: Buffer;
  expiresAt: number;
  attempts: number;
};

type Ticket = {
  channel: VerificationChannel;
  contact: string;
  expiresAt: number;
};

type RateLimit = {
  sends: number[];
  expiresAt: number;
};

type VerificationServiceOptions = {
  now?: () => number;
  generateCode?: () => string;
  generateToken?: () => string;
};

type VerificationSendResult = {
  challengeId: string;
  expiresInSeconds: number;
  resendAfterSeconds: number;
};

const challengeLifetimeMs = 5 * 60 * 1000;
const ticketLifetimeMs = 10 * 60 * 1000;
const rateWindowMs = 15 * 60 * 1000;
const ipRateWindowMs = 60 * 60 * 1000;
const emailResendCooldownMs = 60 * 1000;
const maximumCodeAttempts = 5;

export class VerificationService {
  private readonly challenges = new Map<string, Challenge>();
  private readonly activeChallenges = new Map<string, string>();
  private readonly tickets = new Map<string, Ticket>();
  private readonly rateLimits = new Map<string, RateLimit>();
  private readonly resendCooldowns = new Map<string, number>();
  private readonly now: () => number;
  private readonly generateCode: () => string;
  private readonly generateToken: () => string;

  constructor(
    private readonly secret: string,
    private readonly deliver: (
      channel: VerificationChannel,
      contact: string,
      code: string,
    ) => Promise<void>,
    options: VerificationServiceOptions = {},
  ) {
    if (secret.length < 32) {
      throw new Error("OTP_SECRET must contain at least 32 characters.");
    }
    this.now = options.now || performance.now.bind(performance);
    this.generateCode =
      options.generateCode ||
      (() => randomInt(100_000, 1_000_000).toString());
    this.generateToken =
      options.generateToken ||
      (() => randomBytes(32).toString("base64url"));
  }

  async send(input: {
    channel: VerificationChannel;
    contact: string;
    ipAddress: string;
  }): Promise<VerificationSendResult> {
    this.pruneExpired();
    const contactKey = `${input.channel}:${input.contact}`;
    const contactLimitKey = this.digest(`contact:${contactKey}`);
    const ipLimitKey = this.digest(`ip:${input.ipAddress}`);
    const now = this.now();
    if (input.channel === "email") {
      const cooldownUntil = this.resendCooldowns.get(contactKey) || 0;
      if (cooldownUntil > now) {
        const retryAfterSeconds = Math.ceil((cooldownUntil - now) / 1000);
        throw new VerificationError(
          429,
          `Please wait ${retryAfterSeconds} seconds before requesting another email code.`,
          retryAfterSeconds,
        );
      }
    }
    this.assertCanSend(contactLimitKey, 3, rateWindowMs);
    this.assertCanSend(ipLimitKey, 20, ipRateWindowMs);
    this.recordSend(contactLimitKey, rateWindowMs);
    this.recordSend(ipLimitKey, ipRateWindowMs);

    const previousChallengeId = this.activeChallenges.get(contactKey);
    if (previousChallengeId) this.challenges.delete(previousChallengeId);

    const code = this.generateCode();
    if (!/^\d{6}$/.test(code)) {
      throw new Error("The verification code generator returned an invalid code.");
    }
    const cooldownUntil =
      input.channel === "email" ? now + emailResendCooldownMs : 0;
    if (cooldownUntil) this.resendCooldowns.set(contactKey, cooldownUntil);
    try {
      await this.deliver(input.channel, input.contact, code);
    } catch (error) {
      if (cooldownUntil && this.resendCooldowns.get(contactKey) === cooldownUntil) {
        this.resendCooldowns.delete(contactKey);
      }
      throw error;
    }

    const challengeId = randomBytes(24).toString("base64url");
    const expiresAt = this.now() + challengeLifetimeMs;
    this.challenges.set(challengeId, {
      channel: input.channel,
      contact: input.contact,
      codeHash: this.digestBuffer(`${challengeId}:${code}`),
      expiresAt,
      attempts: 0,
    });
    this.activeChallenges.set(contactKey, challengeId);
    return {
      challengeId,
      expiresInSeconds: challengeLifetimeMs / 1000,
      resendAfterSeconds:
        input.channel === "email" ? emailResendCooldownMs / 1000 : 0,
    };
  }

  verify(challengeId: string, code: string): string {
    this.pruneExpired();
    const challenge = this.challenges.get(challengeId);
    if (!challenge || challenge.expiresAt <= this.now()) {
      throw new VerificationError(
        400,
        "This code has expired. Request a new verification code.",
      );
    }
    if (!/^\d{6}$/.test(code)) {
      throw new VerificationError(400, "Enter the 6-digit verification code.");
    }

    challenge.attempts += 1;
    const suppliedHash = this.digestBuffer(`${challengeId}:${code}`);
    if (!timingSafeEqual(challenge.codeHash, suppliedHash)) {
      if (challenge.attempts >= maximumCodeAttempts) {
        this.deleteChallenge(challengeId, challenge);
        throw new VerificationError(
          429,
          "Too many incorrect codes. Request a new verification code.",
        );
      }
      throw new VerificationError(400, "That verification code is incorrect.");
    }

    this.deleteChallenge(challengeId, challenge);
    const verificationToken = this.generateToken();
    this.tickets.set(verificationToken, {
      channel: challenge.channel,
      contact: challenge.contact,
      expiresAt: this.now() + ticketLifetimeMs,
    });
    return verificationToken;
  }

  consume(
    verificationToken: string,
    channel: VerificationChannel,
    contact: string,
  ): { channel: VerificationChannel; contact: string } {
    this.pruneExpired();
    const ticket = this.tickets.get(verificationToken);
    if (!ticket || ticket.expiresAt <= this.now()) {
      this.tickets.delete(verificationToken);
      throw new VerificationError(
        400,
        "Contact verification expired. Request and verify a new code.",
      );
    }
    if (ticket.channel !== channel || ticket.contact !== contact) {
      throw new VerificationError(
        400,
        "The verified contact does not match this registration.",
      );
    }
    this.tickets.delete(verificationToken);
    return { channel: ticket.channel, contact: ticket.contact };
  }

  private digest(value: string): string {
    return createHmac("sha256", this.secret).update(value).digest("hex");
  }

  private digestBuffer(value: string): Buffer {
    return createHmac("sha256", this.secret).update(value).digest();
  }

  private assertCanSend(key: string, maximum: number, windowMs: number): void {
    const limit = this.rateLimits.get(key);
    if (
      limit &&
      limit.sends.filter((sentAt) => sentAt > this.now() - windowMs).length >=
        maximum
    ) {
      throw new VerificationError(
        429,
        "Too many verification requests. Wait before requesting another code.",
      );
    }
  }

  private recordSend(key: string, windowMs: number): void {
    const now = this.now();
    const limit = this.rateLimits.get(key) || {
      sends: [],
      expiresAt: now + windowMs,
    };
    limit.sends.push(now);
    limit.expiresAt = now + windowMs;
    this.rateLimits.set(key, limit);
  }

  private deleteChallenge(id: string, challenge: Challenge): void {
    this.challenges.delete(id);
    const contactKey = `${challenge.channel}:${challenge.contact}`;
    if (this.activeChallenges.get(contactKey) === id) {
      this.activeChallenges.delete(contactKey);
    }
  }

  private pruneExpired(): void {
    const now = this.now();
    for (const [id, challenge] of this.challenges) {
      if (challenge.expiresAt <= now) this.deleteChallenge(id, challenge);
    }
    for (const [token, ticket] of this.tickets) {
      if (ticket.expiresAt <= now) this.tickets.delete(token);
    }
    for (const [key, limit] of this.rateLimits) {
      if (limit.expiresAt <= now) this.rateLimits.delete(key);
      else {
        limit.sends = limit.sends.filter(
          (sentAt) => sentAt > now - ipRateWindowMs,
        );
      }
    }
    for (const [key, cooldownUntil] of this.resendCooldowns) {
      if (cooldownUntil <= now) this.resendCooldowns.delete(key);
    }
  }
}
