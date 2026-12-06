import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import express, { type ErrorRequestHandler } from "express";
import sharp from "sharp";
import test from "node:test";
import {
  calculateDiscountTotals,
  COUPON_ALREADY_REDEEMED_MESSAGE,
  createApi,
  getAppointmentSlots,
  makeCashOfficialReceiptNo,
  validateReceiptImage,
} from "./api.js";
import { classifyReceiptAmount } from "./paymentReceipt.js";
import {
  areDistinctImageHashes,
  isFaceMatch,
} from "./security.js";
import { ID_MISMATCH_MESSAGE } from "./identity.js";
import { VerificationError, VerificationService } from "./verification.js";

test("coupon totals apply the discount before downpayment and balance calculations", () => {
  assert.deepEqual(calculateDiscountTotals(1000, 20), {
    originalTotal: 1000,
    discountPercent: 20,
    discountAmount: 200,
    total: 800,
    downpayment: 160,
    balance: 640,
  });
  assert.deepEqual(calculateDiscountTotals(100.01, 12.5), {
    originalTotal: 100.01,
    discountPercent: 12.5,
    discountAmount: 12.5,
    total: 87.51,
    downpayment: 17.5,
    balance: 70.01,
  });
  assert.throws(() => calculateDiscountTotals(100, 100), RangeError);
  assert.equal(
    COUPON_ALREADY_REDEEMED_MESSAGE,
    "You have already used your one-time coupon. Each account is allowed to redeem only one coupon.",
  );
});

test("feedback submission requires an authenticated customer account", async () => {
  const app = express();
  app.use(express.json());
  app.use((request, response, next) => {
    const role = request.get("x-test-role");
    if (role) {
      response.locals.user = {
        id: 1,
        username: "test-user",
        full_name: "Test User",
        role,
      };
    }
    next();
  });
  app.use(
    "/api",
    createApi({
      sessionSecret: "a-long-test-session-secret-that-is-not-production",
      faceKey: Buffer.alloc(32, 1),
      verification: new VerificationService(
        "a-long-test-otp-secret-that-is-not-production",
        async () => undefined,
      ),
      cookieSecure: false,
      timeZone: "Asia/Manila",
    }),
  );
  const errorHandler: ErrorRequestHandler = (
    error,
    _request,
    response,
    _next,
  ) => {
    const statusCode =
      error instanceof VerificationError ? error.statusCode : 500;
    response.status(statusCode).json({
      error: error instanceof Error ? error.message : "Unexpected error.",
    });
  };
  app.use(errorHandler);

  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;

  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/reviews`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Anonymous",
        station: "Station 01",
        rating: 5,
        comment: "A test review",
      }),
    });
    assert.deepEqual(
      { status: response.status, body: await response.json() },
      { status: 401, body: { error: "Please sign in first." } },
    );
    const staffResponse = await fetch(
      `http://127.0.0.1:${address.port}/api/reviews`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-test-role": "Staff",
        },
        body: JSON.stringify({
          station: "Station 01",
          rating: 5,
          comment: "A test review",
        }),
      },
    );
    assert.deepEqual(
      { status: staffResponse.status, body: await staffResponse.json() },
      {
        status: 403,
        body: { error: "Your account is not allowed to do that." },
      },
    );
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

test("service photo create and edit reject undecodable image data", async () => {
  const app = express();
  app.use(express.json());
  app.use((_request, response, next) => {
    response.locals.user = {
      id: 1,
      username: "test-staff",
      full_name: "Test Staff",
      role: "Staff",
    };
    next();
  });
  app.use(
    "/api",
    createApi({
      sessionSecret: "a-long-test-session-secret-that-is-not-production",
      faceKey: Buffer.alloc(32, 1),
      verification: new VerificationService(
        "a-long-test-otp-secret-that-is-not-production",
        async () => undefined,
      ),
      cookieSecure: false,
      timeZone: "Asia/Manila",
    }),
  );
  const errorHandler: ErrorRequestHandler = (
    error,
    _request,
    response,
    _next,
  ) => {
    const statusCode =
      error instanceof VerificationError ? error.statusCode : 500;
    response.status(statusCode).json({
      error: error instanceof Error ? error.message : "Unexpected error.",
    });
  };
  app.use(errorHandler);

  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;

  try {
    for (const { method, path } of [
      { method: "POST", path: "/services" },
      { method: "PATCH", path: "/services/1" },
    ] as const) {
      const form = new FormData();
      form.append("title", "Test service");
      form.append("price", "1");
      form.append("desc", "Test service description");
      form.append(
        "image",
        new Blob(["not an image"], { type: "image/png" }),
        "service.png",
      );
      const response = await fetch(
        `http://127.0.0.1:${address.port}/api${path}`,
        { method, body: form },
      );
      assert.deepEqual(
        { status: response.status, body: await response.json() },
        {
          status: 400,
          body: {
            error:
              "The service photo could not be decoded. Upload a valid JPEG, PNG, or WebP image.",
          },
        },
      );
    }
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

test("requires two distinct SHA-256 fingerprints for ID sides", () => {
  const front = "a".repeat(64);
  assert.equal(areDistinctImageHashes(front, "b".repeat(64)), true);
  assert.equal(areDistinctImageHashes(front, front), false);
  assert.equal(areDistinctImageHashes(front, "not-a-hash"), false);
  assert.equal(areDistinctImageHashes(front, null), false);
});

test("only matching finite face descriptors pass the login threshold", () => {
  const registered = Array(128).fill(0);
  const sameFace = Array(128).fill(0);
  const differentFace = Array(128).fill(1);
  const nearThresholdFace = Array(128).fill(0);
  nearThresholdFace[0] = 0.7;
  assert.equal(isFaceMatch(registered, sameFace), true);
  assert.equal(isFaceMatch(registered, differentFace), false);
  assert.equal(isFaceMatch(registered, nearThresholdFace), false);
  assert.equal(isFaceMatch(registered, Array(127).fill(0)), false);
});

test("hourly appointment slots use scheduled hours and disable booked or past times", () => {
  const slots = getAppointmentSlots(
    "2030-01-07",
    "2030-01-07",
    "09:30",
    [
      {
        workDays: "Mon,Tue,Wed,Thu,Fri",
        startTime: "09:00:00",
        endTime: "12:00:00",
        station: "Station 01",
      },
    ],
    [{ time: "10:00:00", station: "Station 01" }],
  );
  assert.deepEqual(
    slots.map(({ time, available, reason }) => [time, available, reason || ""]),
    [
      ["09:00", false, "past"],
      ["10:00", false, "booked"],
      ["11:00", true, ""],
    ],
  );
  assert.deepEqual(
    getAppointmentSlots(
      "2030-01-13",
      "2030-01-07",
      "09:00",
      [
        {
          workDays: "Mon,Tue,Wed,Thu,Fri",
          startTime: "09:00:00",
          endTime: "12:00:00",
          station: "Station 01",
        },
      ],
      [],
    ),
    [],
  );
});

test("receipt proof validation rejects blank images without reading receipt text", async () => {
  const blankPng = await sharp({
    create: {
      width: 64,
      height: 64,
      channels: 3,
      background: "#ffffff",
    },
  })
    .png()
    .toBuffer();
  await assert.rejects(
    validateReceiptImage({ buffer: blankPng, mimetype: "image/png" }),
    {
      message:
        "The receipt image appears blank. Upload a receipt with the payment amount visible.",
    },
  );

  const pixels = Buffer.alloc(64 * 64, 255);
  for (let y = 16; y < 48; y += 1) {
    for (let x = 10; x < 54; x += 1) {
      if ((x + y) % 4 === 0) pixels[y * 64 + x] = 0;
    }
  }
  const visiblePng = await sharp(pixels, {
    raw: { width: 64, height: 64, channels: 1 },
  })
    .png()
    .toBuffer();
  assert.equal(
    await validateReceiptImage({
      buffer: visiblePng,
      mimetype: "image/png",
    }),
    ".png",
  );
  const jpg = await sharp(visiblePng).jpeg().toBuffer();
  assert.equal(
    await validateReceiptImage({ buffer: jpg, mimetype: "image/jpg" }),
    ".jpg",
  );
});

test("receipt amount parsing requires an exact match and supports peso and PHP formats", () => {
  assert.equal(classifyReceiptAmount("Amount paid: ₱360", 36000), "match");
  assert.equal(classifyReceiptAmount("Total PHP 360.00", 36000), "match");
  assert.equal(classifyReceiptAmount("Paid 360.00", 36000), "match");
  assert.equal(classifyReceiptAmount("Amount paid: ₱350", 36000), "mismatch");
  assert.equal(classifyReceiptAmount("Transaction reference 849201", 36000), "unreadable");
  assert.equal(classifyReceiptAmount("No amount shown", 36000), "unreadable");
});

test("cash official receipt numbers fit the schema and remain unique per payment", () => {
  const first = makeCashOfficialReceiptNo(1, "2026-11-26");
  const second = makeCashOfficialReceiptNo(2, "2026-11-26");
  assert.equal(first, "OR-261126-0000000001");
  assert.equal(first.length, 20);
  assert.notEqual(first, second);
  assert.throws(() => makeCashOfficialReceiptNo(0, "2026-11-26"), RangeError);
});

test("ESP32 station alerts require a device token and valid alert type", async () => {
  const previousDeviceToken = process.env.ESP32_DEVICE_TOKEN;
  process.env.ESP32_DEVICE_TOKEN = "test-esp32-device-token";
  const app = express();
  app.use(express.json());
  app.use(
    "/api",
    createApi({
      sessionSecret: "a-long-test-session-secret-that-is-not-production",
      faceKey: Buffer.alloc(32, 1),
      verification: new VerificationService(
        "a-long-test-otp-secret-that-is-not-production",
        async () => undefined,
      ),
      cookieSecure: false,
      timeZone: "Asia/Manila",
    }),
  );
  const errorHandler: ErrorRequestHandler = (
    error,
    _request,
    response,
    _next,
  ) => {
    const statusCode =
      error instanceof VerificationError ? error.statusCode : 500;
    response.status(statusCode).json({
      error: error instanceof Error ? error.message : "Unexpected error.",
    });
  };
  app.use(errorHandler);

  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  const endpoint = `http://127.0.0.1:${address.port}/api/device/alerts`;

  try {
    const postAlert = (token?: string, alertType = "call_staff") =>
      fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { "X-Device-Token": token } : {}),
        },
        body: JSON.stringify({ alertType, station: "Station 01" }),
      });

    assert.equal((await postAlert()).status, 401);
    assert.equal((await postAlert("wrong-device-token")).status, 401);
    assert.equal(
      (await postAlert("test-esp32-device-token", "unknown")).status,
      400,
    );
    assert.equal(
      (
        await fetch(`http://127.0.0.1:${address.port}/api/staff/device-alerts`)
      ).status,
      401,
    );
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    if (previousDeviceToken === undefined) {
      delete process.env.ESP32_DEVICE_TOKEN;
    } else {
      process.env.ESP32_DEVICE_TOKEN = previousDeviceToken;
    }
  }
});

test("rejects incomplete registration details and requires a verified contact", async () => {
  const app = express();
  app.use(express.json());
  app.use(
    "/api",
    createApi({
      sessionSecret: "a-long-test-session-secret-that-is-not-production",
      faceKey: Buffer.alloc(32, 1),
      verification: new VerificationService(
        "a-long-test-otp-secret-that-is-not-production",
        async () => undefined,
      ),
      cookieSecure: false,
      timeZone: "Asia/Manila",
    }),
  );
  const errorHandler: ErrorRequestHandler = (
    error,
    _request,
    response,
    _next,
  ) => {
    const statusCode =
      error instanceof VerificationError ? error.statusCode : 500;
    response.status(statusCode).json({
      error: error instanceof Error ? error.message : "Unexpected error.",
    });
  };
  app.use(errorHandler);

  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;

  try {
    const registration = {
      username: "direct-request",
      name: "Direct Request",
      password: "a-valid-test-password",
      verificationChannel: "sms",
      phone: "09171234567",
      email: "customer@gmail.com",
      address: "",
      dateOfBirth: "1990-01-02",
      verificationToken: "unverified-ticket",
      frontIdImageHash: "a".repeat(64),
      backIdImageHash: "b".repeat(64),
      identityDocumentType: "school_id",
      registeredFaceDescriptor: Array(128).fill(0),
    };
    const postRegistration = async (body: Record<string, unknown>) => {
      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/auth/register`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      return { status: response.status, body: await response.json() };
    };
    assert.deepEqual(
      await postRegistration({
        ...registration,
        backIdImageHash: registration.frontIdImageHash,
      }),
      {
        status: 400,
        body: {
          error:
            "Upload and process two different sides of your ID before registration.",
        },
      },
    );
    const registrationWithoutBackHash: Record<string, unknown> = {
      ...registration,
    };
    delete registrationWithoutBackHash.backIdImageHash;
    assert.deepEqual(await postRegistration(registrationWithoutBackHash), {
      status: 400,
      body: {
        error:
          "Upload and process two different sides of your ID before registration.",
      },
    });
    assert.deepEqual(
      await postRegistration({
        ...registration,
        verificationToken: "valid-looking-client-token",
      }),
      {
        status: 400,
        body: { error: ID_MISMATCH_MESSAGE },
      },
    );
    const invalidCases = [
      [{ ...registration, name: "" }, "Full name is required."],
      [
        { ...registration, email: "" },
        "Enter a valid email address (for example, name@example.com).",
      ],
      [
        { ...registration, email: "not-an-email" },
        "Enter a valid email address (for example, name@example.com).",
      ],
      [
        { ...registration, email: "name..dot@example.com" },
        "Enter a valid email address (for example, name@example.com).",
      ],
      [
        { ...registration, email: "name@localhost" },
        "Enter a valid email address (for example, name@example.com).",
      ],
      [{ ...registration, name: "John123 Smith" }, "Enter a valid full name."],
      [
        { ...registration, identityDocumentType: "passport", dateOfBirth: "" },
        "Date of birth is required.",
      ],
      [{ ...registration, dateOfBirth: "2001-02-29" }, "Enter a valid date of birth."],
      [{ ...registration, dateOfBirth: "2099-01-01" }, "Enter a valid date of birth."],
      [{ ...registration, dateOfBirth: 19900102 }, "Enter a valid date of birth."],
    ] as const;

    for (const [body, error] of invalidCases) {
      assert.deepEqual(await postRegistration(body), {
        status: 400,
        body: { error },
      });
    }
    for (const [email, name] of [
      ["name@yahoo.com", "Garcia, Zairah L."],
      ["first.last+salon@outlook.com", "María-José O'Connor"],
    ]) {
      assert.deepEqual(
        await postRegistration({ ...registration, email, name }),
        { status: 400, body: { error: ID_MISMATCH_MESSAGE } },
      );
    }

    const completeDetailsWithoutTicket: Record<string, unknown> = {
      ...registration,
    };
    delete completeDetailsWithoutTicket.verificationToken;
    assert.deepEqual(await postRegistration(completeDetailsWithoutTicket), {
      status: 400,
      body: { error: "Verify your contact before registration." },
    });
    const schoolIdWithoutBirthdate: Record<string, unknown> = {
      ...registration,
      dateOfBirth: "",
    };
    delete schoolIdWithoutBirthdate.verificationToken;
    assert.deepEqual(await postRegistration(schoolIdWithoutBirthdate), {
      status: 400,
      body: { error: "Verify your contact before registration." },
    });
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

test("activity log access is limited to owners", async () => {
  const app = express();
  app.use((_request, response, next) => {
    response.locals.user = {
      id: 1,
      username: "test-user",
      full_name: "Test User",
      role: "Staff",
    };
    next();
  });
  app.use(
    "/api",
    createApi({
      sessionSecret: "a-long-test-session-secret-that-is-not-production",
      faceKey: Buffer.alloc(32, 1),
      verification: new VerificationService(
        "a-long-test-otp-secret-that-is-not-production",
        async () => undefined,
      ),
      cookieSecure: false,
      timeZone: "Asia/Manila",
    }),
  );
  const errorHandler: ErrorRequestHandler = (
    error,
    _request,
    response,
    _next,
  ) => {
    const statusCode =
      error instanceof VerificationError ? error.statusCode : 500;
    response.status(statusCode).json({
      error: error instanceof Error ? error.message : "Unexpected error.",
    });
  };
  app.use(errorHandler);

  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;

  try {
    const response = await fetch(
      `http://127.0.0.1:${address.port}/api/activity-log`,
    );
    assert.deepEqual(
      { status: response.status, body: await response.json() },
      {
        status: 403,
        body: { error: "Your account is not allowed to do that." },
      },
    );
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

test("online bookings require receipt proof and customers cannot create walk-ins or payments", async () => {
  const app = express();
  app.use(express.json());
  app.use((_request, response, next) => {
    response.locals.user = {
      id: 1,
      username: "test-customer",
      full_name: "Test Customer",
      role: "Guest",
    };
    next();
  });
  app.use(
    "/api",
    createApi({
      sessionSecret: "a-long-test-session-secret-that-is-not-production",
      faceKey: Buffer.alloc(32, 1),
      verification: new VerificationService(
        "a-long-test-otp-secret-that-is-not-production",
        async () => undefined,
      ),
      cookieSecure: false,
      timeZone: "Asia/Manila",
    }),
  );
  const errorHandler: ErrorRequestHandler = (
    error,
    _request,
    response,
    _next,
  ) => {
    const statusCode =
      error instanceof VerificationError ? error.statusCode : 500;
    response.status(statusCode).json({
      error: error instanceof Error ? error.message : "Unexpected error.",
    });
  };
  app.use(errorHandler);

  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;

  try {
    const missingReceipt = await fetch(
      `http://127.0.0.1:${address.port}/api/bookings`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ serviceId: 1, paymentMethod: "GCash" }),
      },
    );
    assert.deepEqual(
      { status: missingReceipt.status, body: await missingReceipt.json() },
      {
        status: 400,
        body: { error: "Upload your proof of payment before booking." },
      },
    );

    const makeBookingForm = (
      appointmentDate?: string,
      amountVisible = true,
    ) => {
      const form = new FormData();
      form.append("serviceId", "1");
      form.append("paymentMethod", "GCash");
      if (appointmentDate) form.append("appointment_date", appointmentDate);
      form.append("appointment_time", "09:00");
      if (amountVisible) form.append("amountVisible", "true");
      form.append(
        "receipt",
        new Blob(["test receipt"], { type: "image/png" }),
        "receipt.png",
      );
      return form;
    };
    const missingAppointment = await fetch(
      `http://127.0.0.1:${address.port}/api/bookings`,
      { method: "POST", body: makeBookingForm() },
    );
    assert.deepEqual(
      {
        status: missingAppointment.status,
        body: await missingAppointment.json(),
      },
      { status: 400, body: { error: "Appointment date is required." } },
    );

    const unconfirmedAmount = await fetch(
      `http://127.0.0.1:${address.port}/api/bookings`,
      { method: "POST", body: makeBookingForm(undefined, false) },
    );
    assert.deepEqual(
      { status: unconfirmedAmount.status, body: await unconfirmedAmount.json() },
      {
        status: 400,
        body: {
          error:
            "Confirm that the payment amount is clearly visible in the receipt image.",
        },
      },
    );

    const pastAppointment = await fetch(
      `http://127.0.0.1:${address.port}/api/bookings`,
      { method: "POST", body: makeBookingForm("2000-01-01") },
    );
    assert.deepEqual(
      { status: pastAppointment.status, body: await pastAppointment.json() },
      {
        status: 400,
        body: { error: "Choose today or a future appointment date." },
      },
    );

    for (const [path, body] of [
      ["/api/bookings/walk-in", { customerName: "Walk-in", serviceId: 1 }],
      ["/api/bookings/1/payment", { method: "Cash", received: 100 }],
    ] as const) {
      const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      assert.deepEqual(
        { status: response.status, body: await response.json() },
        {
          status: 403,
          body: { error: "Your account is not allowed to do that." },
        },
      );
    }

    for (const path of [
      "/api/bookings/1/receipt",
      "/api/bookings/1/payments/1/receipt",
    ]) {
      const response = await fetch(`http://127.0.0.1:${address.port}${path}`);
      assert.deepEqual(
        { status: response.status, body: await response.json() },
        {
          status: 403,
          body: { error: "Your account is not allowed to do that." },
        },
      );
    }

    const unauthorizedPaymentSettings = await fetch(
      `http://127.0.0.1:${address.port}/api/settings/payment`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          gcashMobileNumber: "09364755589",
          gcashAccountName: "Unauthorized",
          instructions: "Unauthorized settings change",
        }),
      },
    );
    assert.deepEqual(
      {
        status: unauthorizedPaymentSettings.status,
        body: await unauthorizedPaymentSettings.json(),
      },
      {
        status: 403,
        body: { error: "Your account is not allowed to do that." },
      },
    );
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});
