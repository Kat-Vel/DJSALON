import { projectRoot } from "./env.js";
import express, {
  type NextFunction,
  type ErrorRequestHandler,
  type Request,
  type Response,
  type RequestHandler,
} from "express";
import nodemailer from "nodemailer";
import { extname, resolve } from "node:path";
import { readFile } from "node:fs/promises";
import { createApi, ApiError } from "./api.js";
import { pool, query } from "./db.js";
import { parseFaceKey } from "./security.js";
import {
  normalizeContact,
  VerificationError,
  VerificationService,
  type VerificationChannel,
} from "./verification.js";
import { parseFaceMatchThreshold } from "./security.js";
const port = Number(process.env.PORT || 3000);
const otpSecret = process.env.OTP_SECRET || "";
const sessionSecret = process.env.SESSION_SECRET || "";
if (sessionSecret.length < 32) {
  throw new Error(
    "SESSION_SECRET must contain at least 32 characters. Set it in the project .env file.",
  );
}
const faceKey = parseFaceKey(process.env.FACE_DATA_KEY || "");
let smtpTransporter: nodemailer.Transporter | null = null;
const isSmtpPlaceholder = (value: string): boolean => {
  const clean = value.trim().toLowerCase();
  return (
    [
      "yourgmail@gmail.com",
      "your-account@gmail.com",
      "your-16-character-app-password",
      "your-real-google-app-password",
    ].includes(clean) || clean.includes("<your-account@gmail.com>")
  );
};
const getSmtpSettings = () => {
  const host = process.env.SMTP_HOST?.trim();
  const port = Number(process.env.SMTP_PORT);
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.replace(/\s+/g, "").trim();
  const from = process.env.SMTP_FROM?.trim();
  if (
    !host ||
    !Number.isInteger(port) ||
    ![465, 587].includes(port) ||
    !user ||
    !pass ||
    !from ||
    [user, pass, from].some(isSmtpPlaceholder)
  ) {
    throw new VerificationError(
      503,
      "Email is not configured. Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and SMTP_FROM to real Gmail SMTP settings in the project .env file.",
    );
  }
  return { host, port, user, pass, from };
};
const hasSmtpConfiguration = (): boolean => {
  try {
    getSmtpSettings();
    return true;
  } catch (error) {
    if (error instanceof VerificationError && error.statusCode === 503) {
      return false;
    }
    throw error;
  }
};
const createSmtpTransporter = (
  settings: ReturnType<typeof getSmtpSettings>,
): nodemailer.Transporter => {
  return nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.port === 465,
    requireTLS: settings.port === 587,
    auth: { user: settings.user, pass: settings.pass },
    connectionTimeout: 15_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
};
const getSmtpTransporter = (
  settings: ReturnType<typeof getSmtpSettings>,
): nodemailer.Transporter => {
  smtpTransporter ??= createSmtpTransporter(settings);
  return smtpTransporter;
};
type SmtpConnectionStatus = "not-configured" | "checking" | "connected" | "unavailable";
let smtpConnectionStatus: SmtpConnectionStatus = "not-configured";
const smtpErrorCode = (error: unknown): string | undefined => {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return undefined;
  }
  return typeof error.code === "string" ? error.code : undefined;
};
const verifySmtpConnection = async (): Promise<void> => {
  if (!hasSmtpConfiguration()) {
    smtpConnectionStatus = "not-configured";
    console.warn(
      "Gmail SMTP status: NOT CONFIGURED. Replace SMTP setup placeholders in the project .env file with real Gmail SMTP settings.",
    );
    return;
  }
  smtpConnectionStatus = "checking";
  console.log("Checking Gmail SMTP connection...");
  try {
    await getSmtpTransporter(getSmtpSettings()).verify();
    smtpConnectionStatus = "connected";
    console.log("Gmail SMTP connection verified. Status: VERIFIED.");
  } catch (error) {
    smtpTransporter = null;
    smtpConnectionStatus = "unavailable";
    const smtpError = error as NodeJS.ErrnoException & {
      command?: string;
      response?: string;
    };
    console.error("Gmail SMTP connection verification failed. Status: FAILED.", {
      code: smtpError.code,
      message: smtpError.message,
      command: smtpError.command,
      response: smtpError.response,
    });
  }
};
const deliverEmailCode = async (contact: string, code: string): Promise<void> => {
  const settings = getSmtpSettings();
  try {
    const result = await getSmtpTransporter(settings).sendMail({
      from: settings.from,
      to: contact,
      subject: "Your DJ Salon verification code",
      text: `Your DJ Salon verification code is ${code}. It expires in 5 minutes.`,
    });
    if (!result.accepted.length || result.rejected.length) {
      throw new VerificationError(
        502,
        "Gmail SMTP did not accept the verification email. Check the recipient and sender settings.",
      );
    }
  } catch (error) {
    if (error instanceof VerificationError) throw error;
    const code = smtpErrorCode(error);
    console.error("Gmail SMTP delivery failed", { code });
    if (code === "EAUTH") {
      throw new VerificationError(
        502,
        "Gmail SMTP authentication failed. Check SMTP_USER and use a Gmail App Password in SMTP_PASS.",
      );
    }
    if (
      code &&
      ["ECONNECTION", "ECONNREFUSED", "EDNS", "ESOCKET", "ETIMEDOUT"].includes(code)
    ) {
      throw new VerificationError(
        502,
        "Could not connect to Gmail SMTP. Check the network, SMTP_HOST and SMTP_PORT.",
      );
    }
    throw new VerificationError(
      502,
      "Could not send the email verification code. Check Gmail SMTP settings and try again later.",
    );
  }
};
const deliverCode = async (
  channel: VerificationChannel,
  contact: string,
  code: string,
): Promise<void> => {
  if (channel === "sms") {
    const apiKey = process.env.SEMAPHORE_API_KEY;
    if (!apiKey) {
      throw new VerificationError(
        503,
        "SMS is not configured. Add SEMAPHORE_API_KEY to the server .env file.",
      );
    }
    let response: globalThis.Response;
    try {
      response = await fetch("https://api.semaphore.co/api/v4/messages", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          apikey: apiKey,
          number: contact,
          message: `Your DJ Salon verification code is ${code}. It expires in 5 minutes.`,
        }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new VerificationError(
        502,
        "Could not reach the SMS provider. Please try again later.",
      );
    }
    if (!response.ok) {
      throw new VerificationError(
        502,
        "The SMS provider could not accept the message. Check the provider account and try again.",
      );
    }
    let result: unknown;
    try {
      result = await response.json();
    } catch {
      throw new VerificationError(
        502,
        "The SMS provider returned an invalid response.",
      );
    }
    const acceptedMessages =
      Array.isArray(result) &&
      result.length > 0 &&
      result.every(
        (message) =>
          message &&
          typeof message === "object" &&
          "status" in message &&
          ["Pending", "Queued", "Sent"].includes(
            String((message as { status: unknown }).status),
          ),
      );
    if (!acceptedMessages) {
      throw new VerificationError(
        502,
        "The SMS provider did not accept the message. Check its account balance and settings.",
      );
    }
    return;
  }
  await deliverEmailCode(contact, code);
};
const verification = new VerificationService(otpSecret, deliverCode);
const salonTimeZone = process.env.SALON_TIMEZONE || "Asia/Manila";
const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(express.json({ limit: "10kb" }));
app.use((_request, response, next) => {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  next();
});
app.use("/api", (_request, response, next) => {
  response.setHeader("Cache-Control", "no-store");
  next();
});
const asyncRoute =
  (
    handler: (request: Request, response: Response) => Promise<void>,
  ): RequestHandler =>
  (request, response, next: NextFunction) => {
    void handler(request, response).catch(next);
  };
const readChannel = (value: unknown): VerificationChannel => {
  if (value !== "sms" && value !== "email") {
    throw new VerificationError(400, "Choose SMS or email verification.");
  }
  return value;
};
app.get("/api/health", async (_request, response) => {
  let database = false;
  try {
    await query("SELECT 1");
    database = true;
  } catch {
    database = false;
  }
  response.status(database ? 200 : 503).json({
    status: database ? "ok" : "database unavailable",
    database,
    providers: {
      sms: Boolean(process.env.SEMAPHORE_API_KEY),
      email: hasSmtpConfiguration(),
    },
    smtpConnection: smtpConnectionStatus,
  });
});
app.post(
  "/api/verification/send",
  asyncRoute(async (request, response) => {
    const channel = readChannel(request.body?.channel);
    const contact = normalizeContact(channel, request.body?.contact);
    const result = await verification.send({
      channel,
      contact,
      ipAddress: request.ip || "unknown",
    });
    response.status(200).json(result);
  }),
);
app.post(
  "/api/verification/verify",
  asyncRoute(async (request, response) => {
    const challengeId = request.body?.challengeId;
    const code = request.body?.code;
    if (typeof challengeId !== "string" || typeof code !== "string") {
      throw new VerificationError(400, "Enter the verification code.");
    }
    const verificationToken = verification.verify(challengeId, code);
    response.status(200).json({ verificationToken });
  }),
);
app.post(
  "/api/verification/consume",
  asyncRoute(async (request, response) => {
    const token = request.body?.verificationToken;
    if (typeof token !== "string") {
      throw new VerificationError(400, "Verify your contact before registration.");
    }
    const channel = readChannel(request.body?.channel);
    const contact = normalizeContact(channel, request.body?.contact);
    const verifiedContact = verification.consume(token, channel, contact);
    response.status(200).json({ verified: true, ...verifiedContact });
  }),
);
app.use(
  "/api",
  createApi({
    sessionSecret,
    faceKey,
    verification,
    faceMatchThreshold: parseFaceMatchThreshold(process.env.FACE_MATCH_THRESHOLD),
    cookieSecure:
      process.env.COOKIE_SECURE === "true" ||
      (process.env.NODE_ENV === "production" && process.env.COOKIE_SECURE !== "false"),
    timeZone: salonTimeZone,
  }),
);
app.use("/uploads/receipts", (_request, response) => {
  response.sendStatus(404);
});
const servePhpPage =
  (pageName: "index.php" | "login.php" | "register.php"): RequestHandler =>
  asyncRoute(async (_request, response) => {
    const source = await readFile(resolve(projectRoot, pageName), "utf8");
    const html = source.replace(/^<\?php[\s\S]*?\?>\s*/, "");
    response
      .status(200)
      .type("html")
      .send(html);
  });

app.get("/", servePhpPage("index.php"));
app.get("/index.php", servePhpPage("index.php"));
app.get("/login.php", servePhpPage("login.php"));
app.get("/register.php", servePhpPage("register.php"));
app.get("/index.html", (_request, response) => response.redirect(301, "/index.php"));
app.get("/index%20.html", (_request, response) => response.redirect(301, "/index.php"));
app.get("/login.html", (_request, response) => response.redirect(301, "/login.php"));
app.get("/register.html", (_request, response) => response.redirect(301, "/register.php"));
app.use((request, response, next) => {
  const segments = request.path.split("/").filter(Boolean);
  const extension = extname(request.path).toLowerCase();
  if (
    segments.some(
      (segment) =>
        segment.startsWith(".env") ||
        segment === "server" ||
        segment === "database" ||
        segment === "node_modules" ||
        segment === "dist",
    ) ||
    [".ts", ".json", ".map", ".lock", ".sql"].includes(extension)
  ) {
    response.sendStatus(404);
    return;
  }
  next();
});
app.use(express.static(projectRoot, { dotfiles: "deny", index: false }));
const errorHandler: ErrorRequestHandler = (error, request, response, _next) => {
  const statusCode =
    error instanceof VerificationError || error instanceof ApiError
      ? error.statusCode
      : error instanceof SyntaxError && "body" in error
        ? 400
        : 500;
  const message =
    error instanceof VerificationError
      ? error.message
      : statusCode === 400
        ? "The request body must be valid JSON."
        : "The server encountered an unexpected error. Please try again.";
  const retryAfterSeconds =
    error instanceof VerificationError ? error.retryAfterSeconds : undefined;
  if (retryAfterSeconds) {
    response.setHeader("Retry-After", String(retryAfterSeconds));
  }
  if (statusCode >= 500) {
    console.error("API failure", {
      path: request.path,
      errorName: error instanceof Error ? error.name : "UnknownError",
      code: (error as { code?: string } | null)?.code,
    });
  }
  response.status(statusCode).json({
    error: message,
    ...(retryAfterSeconds ? { retryAfterSeconds } : {}),
  });
};
app.use("/api", errorHandler);
void verifySmtpConnection();
const server = app.listen(port, () => {
  console.log(`DJ Salon is running at http://localhost:${port}`);
});
const shutdown = (): void => {
  server.close(() => void pool.end().finally(() => process.exit(0)));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);