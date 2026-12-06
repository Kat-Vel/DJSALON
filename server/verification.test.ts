import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeContact,
  normalizeEmailContact,
  normalizePhoneContact,
  VerificationError,
  VerificationService,
} from "./verification.js";

test("normalizes Philippine phone numbers and valid email addresses", () => {
  assert.equal(normalizePhoneContact("09171234567"), "+639171234567");
  assert.equal(normalizePhoneContact("+639171234567"), "+639171234567");
  assert.equal(
    normalizeEmailContact("  User.Name@GMAIL.COM "),
    "user.name@gmail.com",
  );
  assert.equal(
    normalizeEmailContact("  First.Last+salon@Sub.Example.NET "),
    "first.last+salon@sub.example.net",
  );
  assert.equal(
    normalizeEmailContact("customer@yahoo.com"),
    "customer@yahoo.com",
  );
  for (const address of [
    "username@gmail.com",
    "john123@gmail.com",
    "user.name@gmail.com",
    "name+tag@outlook.com",
  ]) {
    assert.equal(normalizeEmailContact(address), address.toLowerCase());
  }
  assert.equal(
    normalizeContact("email", "John123@gmail.com"),
    "john123@gmail.com",
  );
  assert.throws(
    () => normalizePhoneContact("12345"),
    (error) => error instanceof VerificationError && error.statusCode === 400,
  );
  for (const address of [
    "",
    "not-an-email",
    "name..dot@gmail.com",
    ".name@gmail.com",
    "name.@gmail.com",
    "name@localhost",
    "name@exa_mple.com",
    "name@-example.com",
    "name@example-.com",
    `${"a".repeat(65)}@example.com`,
  ]) {
    assert.throws(
      () => normalizeEmailContact(address),
      (error) =>
        error instanceof VerificationError &&
        error.statusCode === 400 &&
        error.message ===
          "Enter a valid email address (for example, name@example.com).",
    );
  }
});

test("sends a code, verifies the contact, and only consumes its ticket once", async () => {
  const deliveredCodes: string[] = [];
  const now = 1_000;
  const service = new VerificationService(
    "a-long-test-secret-that-is-not-used-in-production",
    async (_channel, _contact, code) => {
      deliveredCodes.push(code);
    },
    {
      now: () => now,
      generateCode: () => "123456",
      generateToken: () => "one-time-test-ticket",
    },
  );

  const { challengeId, expiresInSeconds } = await service.send({
    channel: "email",
    contact: "customer@gmail.com",
    ipAddress: "127.0.0.1",
  });
  assert.equal(deliveredCodes[0], "123456");
  assert.equal(expiresInSeconds, 300);
  assert.throws(
    () => service.verify(challengeId, "000000"),
    (error) => error instanceof VerificationError && error.statusCode === 400,
  );
  const token = service.verify(challengeId, "123456");
  assert.equal(token, "one-time-test-ticket");
  assert.deepEqual(service.consume(token, "email", "customer@gmail.com"), {
    channel: "email",
    contact: "customer@gmail.com",
  });
  assert.throws(() => service.consume(token, "email", "customer@gmail.com"));
});

test("expires codes and limits repeated sends to one contact", async () => {
  let now = 10_000;
  let sequence = 0;
  const service = new VerificationService(
    "another-long-test-secret-that-is-not-production",
    async () => undefined,
    {
      now: () => now,
      generateCode: () => "123456",
      generateToken: () => `ticket-${++sequence}`,
    },
  );
  const request = {
    channel: "sms" as const,
    contact: "+639171234567",
    ipAddress: "127.0.0.2",
  };
  const first = await service.send(request);
  for (let send = 0; send < 2; send += 1) await service.send(request);
  await assert.rejects(
    () => service.send(request),
    (error) => error instanceof VerificationError && error.statusCode === 429,
  );
  now += 5 * 60 * 1000;
  assert.throws(
    () => service.verify(first.challengeId, "123456"),
    (error) => error instanceof VerificationError && error.statusCode === 400,
  );
});

test("code expiry is unaffected by wall-clock adjustments", async () => {
  const realDateNow = Date.now;
  let clockOffset = 0;
  Date.now = () => realDateNow() + clockOffset;
  try {
    const service = new VerificationService(
      "monotonic-clock-test-secret-that-is-long-enough",
      async () => undefined,
      { generateCode: () => "123456" },
    );
    const { challengeId } = await service.send({
      channel: "email",
      contact: "customer@gmail.com",
      ipAddress: "127.0.0.5",
    });

    clockOffset = 10 * 60 * 1000;
    assert.doesNotThrow(() => service.verify(challengeId, "123456"));
  } finally {
    Date.now = realDateNow;
  }
});

test("applies a 60-second cooldown to email resends without changing SMS sends", async () => {
  let now = 20_000;
  const service = new VerificationService(
    "email-cooldown-test-secret-that-is-long-enough",
    async () => undefined,
    {
      now: () => now,
      generateCode: () => "123456",
    },
  );
  const emailRequest = {
    channel: "email" as const,
    contact: "customer@gmail.com",
    ipAddress: "127.0.0.3",
  };

  const first = await service.send(emailRequest);
  assert.equal(first.resendAfterSeconds, 60);
  await assert.rejects(
    () => service.send(emailRequest),
    (error) =>
      error instanceof VerificationError &&
      error.statusCode === 429 &&
      error.retryAfterSeconds === 60,
  );

  const smsResult = await service.send({
    ...emailRequest,
    channel: "sms",
    contact: "+639171234567",
  });
  assert.equal(smsResult.resendAfterSeconds, 0);

  now += 60_000;
  const resent = await service.send(emailRequest);
  assert.equal(resent.resendAfterSeconds, 60);
});

test("rejects an email challenge after five incorrect code attempts", async () => {
  const service = new VerificationService(
    "attempt-limit-test-secret-that-is-long-enough",
    async () => undefined,
    { generateCode: () => "123456" },
  );
  const { challengeId } = await service.send({
    channel: "email",
    contact: "customer@gmail.com",
    ipAddress: "127.0.0.4",
  });

  for (let attempt = 0; attempt < 4; attempt += 1) {
    assert.throws(
      () => service.verify(challengeId, "000000"),
      (error) => error instanceof VerificationError && error.statusCode === 400,
    );
  }
  assert.throws(
    () => service.verify(challengeId, "000000"),
    (error) => error instanceof VerificationError && error.statusCode === 429,
  );
  assert.throws(
    () => service.verify(challengeId, "123456"),
    (error) => error instanceof VerificationError && error.statusCode === 400,
  );
});
