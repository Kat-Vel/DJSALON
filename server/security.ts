import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  scrypt,
  timingSafeEqual,
  type ScryptOptions,
} from "node:crypto";

const scryptAsync = (
  password: string,
  salt: Buffer,
  keylen: number,
  options: ScryptOptions,
): Promise<Buffer> =>
  new Promise((resolvePromise, reject) => {
    scrypt(password, salt, keylen, options, (error, key) =>
      error ? reject(error) : resolvePromise(key),
    );
  });

const SCRYPT = { N: 16384, r: 8, p: 1 };
const KEY_LENGTH = 64;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, KEY_LENGTH, SCRYPT);
  return [
    "scrypt",
    SCRYPT.N,
    SCRYPT.r,
    SCRYPT.p,
    salt.toString("base64url"),
    key.toString("base64url"),
  ].join("$");
}

export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, n, r, p, saltText, hashText] = parts;
  const expected = Buffer.from(hashText, "base64url");
  const key = await scryptAsync(
    password,
    Buffer.from(saltText, "base64url"),
    expected.length,
    { N: Number(n), r: Number(r), p: Number(p) },
  );
  return key.length === expected.length && timingSafeEqual(key, expected);
}

// ---- signed, expiring tokens (session cookie and face-login ticket) --------

export type TokenKind = "session" | "face";
type TokenPayload = { sub: number; kind: TokenKind; exp: number };

export function signToken(
  secret: string,
  userId: number,
  kind: TokenKind,
  lifetimeMs: number,
): string {
  const payload: TokenPayload = {
    sub: userId,
    kind,
    exp: Date.now() + lifetimeMs,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${signature}`;
}

export function readToken(
  secret: string,
  token: unknown,
  kind: TokenKind,
): number | null {
  if (typeof token !== "string") return null;
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;
  const expected = createHmac("sha256", secret).update(body).digest();
  const supplied = Buffer.from(signature, "base64url");
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return null;
  }
  try {
    const payload = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    ) as TokenPayload;
    if (payload.kind !== kind || payload.exp <= Date.now()) return null;
    return Number.isInteger(payload.sub) ? payload.sub : null;
  } catch {
    return null;
  }
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  for (const part of (header || "").split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    if (name) cookies[name] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return cookies;
}

// ---- face descriptor encryption at rest (AES-256-GCM) ----------------------

export function parseFaceKey(hex: string): Buffer {
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error("FACE_DATA_KEY must be 64 hexadecimal characters (32 bytes).");
  }
  return Buffer.from(hex, "hex");
}

export function isFaceDescriptor(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length === 128 &&
    value.every((item) => typeof item === "number" && Number.isFinite(item))
  );
}

export function parseFaceDescriptorBase64(value: unknown): number[] | null {
  if (typeof value !== "string") return null;
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(
      normalized.length + ((4 - (normalized.length % 4)) % 4),
      "=",
    );
    const bytes = Buffer.from(padded, "base64");
    if (bytes.length !== 512) return null;
    const descriptor = Array.from({ length: 128 }, (_item, index) =>
      bytes.readFloatLE(index * 4),
    );
    return isFaceDescriptor(descriptor) ? descriptor : null;
  } catch {
    return null;
  }
}

export function parseFaceMatchThreshold(value: string | undefined): number {
  const threshold = Number(value);
  return Number.isFinite(threshold) && threshold >= 0 && threshold <= 2
    ? threshold
    : 0.6;
}

export function encryptFaceDescriptor(key: Buffer, descriptor: number[]): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(descriptor), "utf8"),
    cipher.final(),
  ]);
  return [iv, cipher.getAuthTag(), ciphertext]
    .map((part) => part.toString("base64url"))
    .join(":");
}

export function decryptFaceDescriptor(key: Buffer, stored: string): number[] | null {
  try {
    const [iv, tag, ciphertext] = stored
      .split(":")
      .map((part) => Buffer.from(part, "base64url"));
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const descriptor: unknown = JSON.parse(plain.toString("utf8"));
    return isFaceDescriptor(descriptor) ? descriptor : null;
  } catch {
    return null;
  }
}

export const FACE_MATCH_THRESHOLD = 0.6;

export function faceDistance(a: number[], b: number[]): number {
  let sum = 0;
  for (let index = 0; index < 128; index += 1) sum += (a[index] - b[index]) ** 2;
  return Math.sqrt(sum);
}

export function isFaceMatch(
  registered: unknown,
  captured: unknown,
  threshold = FACE_MATCH_THRESHOLD,
): boolean {
  if (!isFaceDescriptor(registered) || !isFaceDescriptor(captured)) return false;
  const distance = faceDistance(registered, captured);
  return Number.isFinite(distance) && distance <= threshold;
}

export function areDistinctImageHashes(front: unknown, back: unknown): boolean {
  return (
    typeof front === "string" &&
    typeof back === "string" &&
    /^[0-9a-f]{64}$/i.test(front) &&
    /^[0-9a-f]{64}$/i.test(back) &&
    front.toLowerCase() !== back.toLowerCase()
  );
}

// ---- tiny in-memory attempt limiter ----------------------------------------

export class AttemptLimiter {
  private readonly hits = new Map<string, number[]>();
  constructor(
    private readonly maximum: number,
    private readonly windowMs: number,
  ) {}
  private recent(key: string): number[] {
    const cutoff = Date.now() - this.windowMs;
    const list = (this.hits.get(key) || []).filter((time) => time > cutoff);
    if (list.length) this.hits.set(key, list);
    else this.hits.delete(key);
    return list;
  }
  blocked(key: string): boolean {
    return this.recent(key).length >= this.maximum;
  }
  record(key: string): void {
    this.hits.set(key, [...this.recent(key), Date.now()]);
  }
  clear(key: string): void {
    this.hits.delete(key);
  }
}
