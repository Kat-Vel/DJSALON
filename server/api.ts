import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { basename, extname, resolve } from "node:path";
import {
  Router,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import multer from "multer";
import sharp from "sharp";
import type { PoolConnection, ResultSetHeader } from "mysql2/promise";
import {
  ensureStaffDeviceAlertsSchema,
  ensureBookingPaymentSchema,
  ensureCouponSchema,
  ensureStaffScheduleRequestsSchema,
  execute,
  query,
  transaction,
  type Row,
} from "./db.js";
import { projectRoot } from "./env.js";
import {
  ReceiptAmountVerificationError,
  verifyReceiptAmount,
} from "./paymentReceipt.js";
import {
  AttemptLimiter,
  areDistinctImageHashes,
  decryptFaceDescriptor,
  encryptFaceDescriptor,
  hashPassword,
  isFaceMatch,
  isFaceDescriptor,
  parseFaceDescriptorBase64,
  parseCookies,
  readToken,
  signToken,
  verifyPassword,
} from "./security.js";
import { ID_MISMATCH_MESSAGE, verifyIdentityImages } from "./identity.js";
import {
  VerificationError,
  normalizeEmailContact,
  normalizePhoneContact,
  type VerificationChannel,
  type VerificationService,
} from "./verification.js";

export class ApiError extends VerificationError {}

export type ApiConfig = {
  sessionSecret: string;
  faceKey: Buffer;
  verification: VerificationService;
  cookieSecure: boolean;
  timeZone: string;
  faceMatchThreshold?: number;
};

const SESSION_COOKIE = "djsalon_session";
const SESSION_MS = 8 * 60 * 60 * 1000;
const FACE_TICKET_MS = 5 * 60 * 1000;
const registrationNamePattern =
  /^\p{L}[\p{L}\p{M}]*(?:[ '\u2019.-]\p{L}[\p{L}\p{M}]*)*(?:,\s*\p{L}[\p{L}\p{M}]*(?:[ '\u2019.-]\p{L}[\p{L}\p{M}]*)*\.?)?$/u;
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const SERVICE_STATION_NAME = "Station 01";
const PAY_METHODS = ["Cash", "GCash", "Maya", "Bank", "Card"];
const ONLINE_PAYMENT_METHODS = ["GCash", "Maya", "Bank"];
const RECEIPT_LIMIT_BYTES = 5 * 1024 * 1024;
const SERVICE_IMAGE_LIMIT_BYTES = 5 * 1024 * 1024;
const ID_IMAGE_LIMIT_BYTES = 10 * 1024 * 1024;
const DEFAULT_GCASH_MOBILE_NUMBER = "09364755589";
const DEFAULT_GCASH_ACCOUNT_NAME = "DJ Salon";
const DEFAULT_PAYMENT_INSTRUCTIONS =
  "Send the required 20% downpayment using the payment details shown here, then upload your receipt. Staff will verify the payment before accepting your booking.";
export const COUPON_ALREADY_REDEEMED_MESSAGE =
  "You have already used your one-time coupon. Each account is allowed to redeem only one coupon.";
const receiptDirectory = resolve(projectRoot, "uploads", "receipts");
const serviceImageDirectory = resolve(projectRoot, "uploads", "services");
const WEEKDAYS_BY_UTC_INDEX = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

type AppointmentSchedule = {
  workDays: string;
  startTime: string;
  endTime: string;
  station: string;
};

type AppointmentReservation = {
  time: string;
  station: string;
};

type AppointmentSlot = {
  time: string;
  available: boolean;
  reason?: "past" | "booked";
  station?: string;
};

function isValidAppointmentDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function timeInMinutes(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.slice(0, 5));
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function getAppointmentSlots(
  date: string,
  today: string,
  currentTime: string,
  schedules: AppointmentSchedule[],
  reservations: AppointmentReservation[],
): AppointmentSlot[] {
  if (!isValidAppointmentDate(date) || date < today) return [];
  const weekday = WEEKDAYS_BY_UTC_INDEX[new Date(`${date}T00:00:00Z`).getUTCDay()];
  const stationsByTime = new Map<string, Set<string>>();

  for (const schedule of schedules) {
    if (!String(schedule.workDays).split(",").includes(weekday)) continue;
    const start = timeInMinutes(schedule.startTime);
    const end = timeInMinutes(schedule.endTime);
    if (start === null || end === null || end <= start) continue;
    for (let slotStart = start; slotStart + 60 <= end; slotStart += 60) {
      const time = `${String(Math.floor(slotStart / 60)).padStart(2, "0")}:${String(slotStart % 60).padStart(2, "0")}`;
      const stations = stationsByTime.get(time) || new Set<string>();
      stations.add(SERVICE_STATION_NAME);
      stationsByTime.set(time, stations);
    }
  }

  const booked = new Set(
    reservations.map(
      (reservation) =>
        `${SERVICE_STATION_NAME}\u0000${String(reservation.time).slice(0, 5)}`,
    ),
  );
  const currentMinutes = timeInMinutes(currentTime);

  return [...stationsByTime.entries()]
    .sort(([first], [second]) => first.localeCompare(second))
    .map(([time, stations]) => {
      const slotMinutes = timeInMinutes(time);
      if (
        date === today &&
        currentMinutes !== null &&
        slotMinutes !== null &&
        slotMinutes <= currentMinutes
      ) {
        return { time, available: false, reason: "past" };
      }
      const station = [...stations].sort().find(
        (candidate) => !booked.has(`${candidate}\u0000${time}`),
      );
      return station
        ? { time, available: true, station }
        : { time, available: false, reason: "booked" };
    });
}

const identityImageUploader = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: ID_IMAGE_LIMIT_BYTES, files: 2, fields: 30 },
  fileFilter: (_request, file, callback) => {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) {
      callback(
        new ApiError(400, "Upload both ID sides as JPEG, PNG, or WebP images."),
      );
      return;
    }
    callback(null, true);
  },
}).fields([
  { name: "frontIdImage", maxCount: 1 },
  { name: "backIdImage", maxCount: 1 },
]);
const identityImageUpload: RequestHandler = (request, response, next) => {
  identityImageUploader(request, response, (error: unknown) => {
    if (!error) {
      next();
      return;
    }
    if (error instanceof multer.MulterError) {
      next(
        new ApiError(
          400,
          error.code === "LIMIT_FILE_SIZE"
            ? "Each ID image must be no larger than 10 MB."
            : "Upload one front image and one back image for your ID.",
        ),
      );
      return;
    }
    next(error);
  });
};
const receiptUploader = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: RECEIPT_LIMIT_BYTES, files: 1, fields: 30, fieldSize: 4096 },
  fileFilter: (_request, file, callback) => {
    if (
      !["image/jpeg", "image/jpg", "image/png", "image/webp"].includes(
        file.mimetype,
      )
    ) {
      callback(
        new ApiError(400, "Upload a JPEG, JPG, PNG, or WebP receipt image."),
      );
      return;
    }
    callback(null, true);
  },
});
const serviceImageUploader = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: SERVICE_IMAGE_LIMIT_BYTES,
    files: 1,
    fields: 10,
    fieldSize: 4096,
  },
  fileFilter: (_request, file, callback) => {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) {
      callback(
        new ApiError(400, "Upload a JPEG, PNG, or WebP service photo."),
      );
      return;
    }
    callback(null, true);
  },
}).single("image");

function receiptImageExtension(
  file: Pick<Express.Multer.File, "buffer" | "mimetype">,
): string {
  const header = file.buffer.subarray(0, 12);
  if (
    ["image/jpeg", "image/jpg"].includes(file.mimetype) &&
    header[0] === 0xff &&
    header[1] === 0xd8 &&
    header[2] === 0xff
  ) {
    return ".jpg";
  }
  if (
    file.mimetype === "image/png" &&
    header.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  ) {
    return ".png";
  }
  if (
    file.mimetype === "image/webp" &&
    header.toString("ascii", 0, 4) === "RIFF" &&
    header.toString("ascii", 8, 12) === "WEBP"
  ) {
    return ".webp";
  }
  throw new ApiError(
    400,
    "The receipt must be a valid JPEG, JPG, PNG, or WebP image.",
  );
}

export async function validateReceiptImage(
  file: Pick<Express.Multer.File, "buffer" | "mimetype">,
): Promise<string> {
  const extension = receiptImageExtension(file);
  let grayscale: Buffer;
  try {
    grayscale = await sharp(file.buffer)
      .rotate()
      .flatten({ background: "#ffffff" })
      .resize(64, 64, { fit: "fill" })
      .greyscale()
      .raw()
      .toBuffer();
  } catch {
    throw new ApiError(
      400,
      "The receipt image could not be decoded. Upload a valid image.",
    );
  }

  let min = 255;
  let max = 0;
  let sum = 0;
  for (const pixel of grayscale) {
    min = Math.min(min, pixel);
    max = Math.max(max, pixel);
    sum += pixel;
  }
  const mean = sum / grayscale.length;
  let squaredDifference = 0;
  for (const pixel of grayscale) {
    squaredDifference += (pixel - mean) ** 2;
  }
  const standardDeviation = Math.sqrt(squaredDifference / grayscale.length);

  // This rejects uniform blank images only; it deliberately does not read receipt text.
  if (max - min < 8 || standardDeviation < 1.5) {
    throw new ApiError(
      400,
      "The receipt image appears blank. Upload a receipt with the payment amount visible.",
    );
  }
  return extension;
}

async function saveReceipt(file: Express.Multer.File): Promise<string> {
  const extension = await validateReceiptImage(file);
  await mkdir(receiptDirectory, { recursive: true });
  const filename = `${randomBytes(18).toString("hex")}${extension}`;
  await writeFile(resolve(receiptDirectory, filename), file.buffer, {
    flag: "wx",
    mode: 0o600,
  });
  return filename;
}

async function saveServiceImage(
  file: Express.Multer.File,
): Promise<{ imageUrl: string; filename: string }> {
  let optimizedImage: Buffer;
  try {
    const image = sharp(file.buffer, { limitInputPixels: 40_000_000 });
    const metadata = await image.metadata();
    if (!["jpeg", "png", "webp"].includes(metadata.format || "")) {
      throw new ApiError(400, "Upload a valid JPEG, PNG, or WebP service photo.");
    }
    optimizedImage = await sharp(file.buffer, {
      limitInputPixels: 40_000_000,
    })
      .rotate()
      .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      400,
      "The service photo could not be decoded. Upload a valid JPEG, PNG, or WebP image.",
    );
  }

  await mkdir(serviceImageDirectory, { recursive: true });
  const filename = `${randomBytes(18).toString("hex")}.webp`;
  await writeFile(resolve(serviceImageDirectory, filename), optimizedImage, {
    flag: "wx",
    mode: 0o644,
  });
  return { imageUrl: `/uploads/services/${filename}`, filename };
}

async function removeServiceImage(filename: string): Promise<void> {
  await unlink(resolve(serviceImageDirectory, basename(filename))).catch(
    (error: unknown) => {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "ENOENT"
      ) {
        return;
      }
      throw error;
    },
  );
}

async function verifyBookingReceiptAmount(
  file: Express.Multer.File,
  downpayment: number,
): Promise<void> {
  await validateReceiptImage(file);
  try {
    await verifyReceiptAmount(file.buffer, Math.round(downpayment * 100));
  } catch (error) {
    if (!(error instanceof ReceiptAmountVerificationError)) throw error;
    if (error.code === "unreadable") {
      throw new ApiError(
        400,
        "The payment amount could not be detected. Upload a clearer receipt.",
      );
    }
    if (error.code === "mismatch") {
      throw new ApiError(
        400,
        "Receipt amount does not match the required 20% downpayment amount.",
      );
    }
    throw new ApiError(
      503,
      "Receipt OCR verification is temporarily unavailable. Please try again.",
    );
  }
}

async function removeReceipt(filename: string | null | undefined): Promise<void> {
  if (!filename) return;
  await unlink(resolve(receiptDirectory, basename(filename))).catch((error: unknown) => {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return;
    }
    throw error;
  });
}

async function sendStoredReceipt(
  response: Response,
  filename: string,
): Promise<void> {
  const safeFilename = basename(filename);
  let image: Buffer;
  try {
    image = await readFile(resolve(receiptDirectory, safeFilename));
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      throw new ApiError(404, "That receipt image is no longer available.");
    }
    throw error;
  }
  const extension = extname(safeFilename).toLowerCase();
  response.setHeader("Cache-Control", "private, no-store");
  response.setHeader("Content-Disposition", "inline");
  response.type(
    extension === ".png"
      ? "image/png"
      : extension === ".webp"
        ? "image/webp"
        : "image/jpeg",
  );
  response.send(image);
}

function makePaymentReceiptNo(bookingId: number): string {
  return `R-${String(bookingId).padStart(6, "0").slice(-6)}-${randomBytes(3)
    .toString("hex")
    .toUpperCase()}`;
}

export function makeCashOfficialReceiptNo(
  paymentId: number,
  date: string,
): string {
  if (!Number.isInteger(paymentId) || paymentId < 1 || paymentId > 4_294_967_295) {
    throw new RangeError("Payment ID must fit the database payment identifier.");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new RangeError("Receipt date must use YYYY-MM-DD.");
  }
  return `OR-${date.replace(/-/g, "").slice(2)}-${String(paymentId).padStart(10, "0")}`;
}
const ID_TYPES = [
  "national_id",
  "school_id",
  "drivers_license",
  "passport",
  "umid_sss_gsis",
  "philhealth",
  "postal_id",
  "prc_id",
  "voters_id",
  "tin_id",
];
const ACTIVITY_LOG_DDL = `CREATE TABLE IF NOT EXISTS activity_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id INT UNSIGNED NOT NULL,
  user_name VARCHAR(120) NOT NULL,
  user_role VARCHAR(20) NOT NULL,
  activity VARCHAR(120) NOT NULL,
  record_reference VARCHAR(255) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP(),
  PRIMARY KEY (id),
  KEY idx_activity_created (created_at, id),
  KEY idx_activity_user_name (user_name),
  KEY idx_activity_role (user_role),
  KEY idx_activity_type (activity)
) ENGINE=InnoDB`;
type ActivityAction =
  | "sign_in"
  | "sign_out"
  | "account_created"
  | "account_updated"
  | "account_deleted"
  | "schedule_created"
  | "schedule_updated"
  | "schedule_request"
  | "schedule_response";
type ActivityActor = {
  id: number;
  fullName: string;
  username: string;
  role: "Owner" | "Staff" | "Guest";
};

const wrap =
  (handler: (request: Request, response: Response) => Promise<void>): RequestHandler =>
  (request, response, next: NextFunction) => {
    void handler(request, response).catch(next);
  };

const receiveReceiptField = (
  fieldName: "receipt" | "proof" | "refundProof",
): RequestHandler =>
  (request, response, next) => {
    receiptUploader.single(fieldName)(request, response, (error: unknown) => {
      if (error instanceof multer.MulterError) {
        const uploadDescription =
          fieldName === "proof"
            ? "signed receipt photo"
            : fieldName === "refundProof"
              ? "refund receipt image"
              : "receipt image";
        next(
          new ApiError(
            400,
            error.code === "LIMIT_FILE_SIZE"
              ? "Receipt images must be 5 MB or smaller."
              : `Upload one ${uploadDescription}.`,
          ),
        );
        return;
      }
      next(error);
    });
  };
const receiveReceipt = receiveReceiptField("receipt");
const receivePaymentProof = receiveReceiptField("proof");
const receiveRefundProof = receiveReceiptField("refundProof");
const receiveServiceImage: RequestHandler = (request, response, next) => {
  serviceImageUploader(request, response, (error: unknown) => {
    if (error instanceof multer.MulterError) {
      next(
        new ApiError(
          400,
          error.code === "LIMIT_FILE_SIZE"
            ? "Service photos must be 5 MB or smaller."
            : "Upload one service photo.",
        ),
      );
      return;
    }
    next(error);
  });
};

const me = (response: Response): Row => response.locals.user as Row;
const shortName = (name: string): string => name.replace(/\s*\(.*\)\s*$/, "");
const round2 = (value: number): number => Math.round(value * 100) / 100;

export function calculateDiscountTotals(
  originalTotal: number,
  discountPercent: number,
): {
  originalTotal: number;
  discountPercent: number;
  discountAmount: number;
  total: number;
  downpayment: number;
  balance: number;
} {
  if (
    !Number.isFinite(originalTotal) ||
    originalTotal < 0 ||
    !Number.isFinite(discountPercent) ||
    discountPercent < 0 ||
    discountPercent >= 100
  ) {
    throw new RangeError("Invalid booking total or discount percentage.");
  }
  const roundedTotal = round2(originalTotal);
  const roundedPercent = round2(discountPercent);
  const discountAmount = round2((roundedTotal * roundedPercent) / 100);
  const total = round2(roundedTotal - discountAmount);
  const downpayment = round2(total * 0.2);
  return {
    originalTotal: roundedTotal,
    discountPercent: roundedPercent,
    discountAmount,
    total,
    downpayment,
    balance: round2(total - downpayment),
  };
}

function positiveInt(value: unknown, label = "id"): number {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) {
    throw new ApiError(400, `Invalid ${label}.`);
  }
  return number;
}

function parseActivityReference(value: unknown): {
  username: string;
  description: string;
} {
  if (typeof value !== "string" || !value) {
    return { username: "", description: "" };
  }
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      const reference = parsed as Record<string, unknown>;
      return {
        username:
          typeof reference.username === "string" ? reference.username : "",
        description:
          typeof reference.description === "string"
            ? reference.description
            : "",
      };
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  return { username: "", description: value };
}

function serializeActivityReference(username: string, description: string): string {
  let detail = description;
  let reference = JSON.stringify({ username, description: detail });
  while (reference.length > 255 && detail.length) {
    detail = detail.slice(0, -1);
    reference = JSON.stringify({ username, description: detail });
  }
  return reference;
}

function text(value: unknown, label: string, max: number, required = true): string {
  const clean = typeof value === "string" ? value.trim() : "";
  if (required && !clean) throw new ApiError(400, `${label} is required.`);
  if (clean.length > max) throw new ApiError(400, `${label} is too long (max ${max}).`);
  return clean;
}

function couponInput(value: unknown): {
  code: string;
  title: string;
  description: string;
  discountPercent: number;
  active: boolean;
} {
  const body =
    typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : {};
  const code = text(body.code, "Coupon code", 40).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]{1,39}$/.test(code)) {
    throw new ApiError(
      400,
      "Coupon codes must be 2–40 letters, numbers, hyphens, or underscores.",
    );
  }
  const rawPercent = body.discountPercent;
  const discountPercent =
    typeof rawPercent === "number" || typeof rawPercent === "string"
      ? Number(rawPercent)
      : Number.NaN;
  const roundedPercent = round2(discountPercent);
  if (
    !Number.isFinite(discountPercent) ||
    roundedPercent <= 0 ||
    roundedPercent >= 100
  ) {
    throw new ApiError(400, "Discount percentage must be from 0.01 to 99.99.");
  }
  if (typeof body.active !== "boolean") {
    throw new ApiError(400, "Choose whether this offer is active.");
  }
  return {
    code,
    title: text(body.title, "Offer name", 120),
    description: text(body.description, "Description", 500, false),
    discountPercent: roundedPercent,
    active: body.active,
  };
}

const couponJson = (row: Row) => ({
  id: Number(row.id),
  code: String(row.code),
  title: String(row.title),
  description: String(row.description || ""),
  discountPercent: Number(row.discount_percent),
  active: Boolean(row.active),
});

function isDuplicate(error: unknown): error is { sqlMessage?: string } {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as Record<string, unknown>).code === "ER_DUP_ENTRY"
  );
}

function isDuplicateKey(error: unknown, key: string): boolean {
  if (!isDuplicate(error)) return false;
  const detail = error as Record<string, unknown>;
  return String(detail.message || detail.sqlMessage || "").includes(key);
}

const publicUser = (row: Row) => ({
  id: row.id,
  username: row.username,
  name: row.full_name,
  role: row.role,
  phone: row.phone,
  email: row.email,
  verificationChannel: row.verification_channel,
  dateOfBirth: row.date_of_birth,
  address: row.address,
  identityDocumentType: row.identity_document_type,
  identityVerified: Boolean(row.identity_verified),
  active: Boolean(row.active),
  hasFace: Boolean(row.face_descriptor_enc),
});

const listedUser = (row: Row) => ({
  id: row.id,
  username: row.username,
  name: row.full_name,
  role: row.role,
  active: Boolean(row.active),
  hasFace: Boolean(row.face_descriptor_enc),
});

const serviceJson = (row: Row) => ({
  id: row.id,
  active: Boolean(row.active),
  title: row.title,
  price: row.price,
  desc: row.description,
  img: row.image_url,
});

function validImageUrl(value: string): string {
  if (!value) return "";
  if (/^https?:\/\//i.test(value) || !/^[a-z][a-z0-9+.-]*:/i.test(value)) return value;
  throw new ApiError(400, "The image must be an http(s) link or a site path.");
}

export function createApi(config: ApiConfig): Router {
  const router = Router();
  const loginLimiter = new AttemptLimiter(8, 15 * 60 * 1000);
  const faceLimiter = new AttemptLimiter(5, 15 * 60 * 1000);
  const reviewLimiter = new AttemptLimiter(5, 60 * 60 * 1000);
  const receiptOcrLimiter = new AttemptLimiter(20, 15 * 60 * 1000);
  let dummyHash: Promise<string> | null = null;
  let activityTableReady: Promise<void> | null = null;
  let bookingPaymentSchemaReady: Promise<void> | null = null;

  const ensureActivityTable = (): Promise<void> => {
    if (!activityTableReady) {
      activityTableReady = execute(ACTIVITY_LOG_DDL)
        .then(() => undefined)
        .catch((error: unknown) => {
          activityTableReady = null;
          throw error;
        });
    }
    return activityTableReady;
  };
  const ensureBookingPayments = (): Promise<void> => {
    if (!bookingPaymentSchemaReady) {
      bookingPaymentSchemaReady = ensureBookingPaymentSchema()
        .then(() => ensureCouponSchema())
        .catch((error: unknown) => {
          bookingPaymentSchemaReady = null;
          throw error;
        });
    }
    return bookingPaymentSchemaReady;
  };
  const loadPaymentSettings = async (): Promise<{
    gcashMobileNumber: string;
    gcashAccountName: string;
    instructions: string;
  }> => {
    const existingRows = await query(
      `SELECT setting_key, setting_value FROM settings
        WHERE setting_key IN ('payment_details','gcash_mobile_number',
                              'gcash_account_name','payment_instructions')`,
    );
    const existing = new Map(
      existingRows.map((row) => [
        String(row.setting_key),
        String(row.setting_value || ""),
      ]),
    );
    const defaults = [
      ["gcash_mobile_number", DEFAULT_GCASH_MOBILE_NUMBER],
      ["gcash_account_name", DEFAULT_GCASH_ACCOUNT_NAME],
      [
        "payment_instructions",
        existing.get("payment_details")?.trim() || DEFAULT_PAYMENT_INSTRUCTIONS,
      ],
    ] as const;
    for (const [key, value] of defaults) {
      if (!existing.has(key) || (!existing.get(key)?.trim() && value)) {
        await execute(
          `INSERT INTO settings (setting_key, setting_value) VALUES (?, ?)
           ON DUPLICATE KEY UPDATE setting_value =
             IF(TRIM(setting_value) = '', VALUES(setting_value), setting_value)`,
          [key, value],
        );
      }
    }
    const rows = await query(
      `SELECT setting_key, setting_value FROM settings
        WHERE setting_key IN ('gcash_mobile_number','gcash_account_name',
                              'payment_instructions')`,
    );
    const values = new Map(
      rows.map((row) => [
        String(row.setting_key),
        String(row.setting_value || ""),
      ]),
    );
    return {
      gcashMobileNumber:
        values.get("gcash_mobile_number") || DEFAULT_GCASH_MOBILE_NUMBER,
      gcashAccountName: values.get("gcash_account_name") || "",
      instructions: values.get("payment_instructions") || "",
    };
  };
  const activityActor = (user: Row): ActivityActor => ({
    id: Number(user.id),
    fullName: String(user.full_name),
    username: String(user.username),
    role: user.role as ActivityActor["role"],
  });
  const writeActivity = async (
    actor: ActivityActor,
    action: ActivityAction,
    description: string,
    connection?: PoolConnection,
  ): Promise<void> => {
    await ensureActivityTable();
    const sql = `INSERT INTO activity_logs
      (user_id, user_name, user_role, activity, record_reference, created_at)
      VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP())`;
    const params = [
      actor.id,
      actor.fullName,
      actor.role,
      action,
      serializeActivityReference(actor.username, description),
    ];
    if (connection) await connection.execute(sql, params);
    else await execute(sql, params);
  };
  const salonDate = (date: Date = new Date()): string =>
    date.toLocaleDateString("en-CA", { timeZone: config.timeZone });
  const utcToDate = (value: string): Date => new Date(value.replace(" ", "T") + "Z");
  const activityTimestamp = (value: string): string =>
    utcToDate(value).toLocaleString("en-PH", {
      timeZone: config.timeZone,
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true,
    });
  const salonTime = (value: string): string =>
    utcToDate(value).toLocaleTimeString("en-US", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: config.timeZone,
    });
  const salonClock = (): string =>
    new Intl.DateTimeFormat("en-GB", {
      timeZone: config.timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(new Date());
  const serviceStationIsActive = async (): Promise<boolean> => {
    const rows = await query(
      "SELECT setting_value FROM settings WHERE setting_key = 'service_station_active'",
    );
    return !rows.length || String(rows[0].setting_value) === "1";
  };
  const lockServiceStation = async (
    connection: PoolConnection,
  ): Promise<boolean> => {
    await connection.execute(
      "INSERT IGNORE INTO settings (setting_key, setting_value) VALUES ('service_station_active', '1')",
    );
    const [rows] = await connection.query<Row[]>(
      "SELECT setting_value FROM settings WHERE setting_key = 'service_station_active' FOR UPDATE",
    );
    return String(rows[0]?.setting_value || "1") === "1";
  };

  // ---- session ------------------------------------------------------------
  const setSession = (response: Response, userId: number): void => {
    response.cookie(SESSION_COOKIE, signToken(config.sessionSecret, userId, "session", SESSION_MS), {
      httpOnly: true,
      sameSite: "lax",
      secure: config.cookieSecure,
      maxAge: SESSION_MS,
      path: "/",
    });
  };

  router.use((request, response, next) => {
    const token = parseCookies(request.headers.cookie)[SESSION_COOKIE];
    const userId = readToken(config.sessionSecret, token, "session");
    if (!userId) {
      next();
      return;
    }
    query("SELECT * FROM users WHERE id = ? AND active = 1 AND identity_verified = 1", [userId])
      .then((rows) => {
        if (rows[0]) response.locals.user = rows[0];
        next();
      })
      .catch(next);
  });

  const requireRole =
    (...roles: string[]): RequestHandler =>
    (_request, response, next) => {
      const user = response.locals.user as Row | undefined;
      if (!user) {
        next(new ApiError(401, "Please sign in first."));
        return;
      }
      if (!roles.includes(user.role)) {
        next(new ApiError(403, "Your account is not allowed to do that."));
        return;
      }
      next();
    };
  const staffOnly = requireRole("Owner", "Staff");

  const mapStaffDeviceAlert = (row: Row) => ({
    id: Number(row.id),
    station: String(row.station),
    alertType: String(row.alert_type),
    status: String(row.status),
    createdAt: activityTimestamp(String(row.created_at)),
    acknowledgedAt: row.acknowledged_at
      ? activityTimestamp(String(row.acknowledged_at))
      : "",
    acknowledgedBy: String(row.acknowledged_by_name || ""),
  });

  router.post(
    "/device/alerts",
    wrap(async (request, response) => {
      const expectedToken = process.env.ESP32_DEVICE_TOKEN?.trim();
      if (!expectedToken) {
        throw new ApiError(503, "ESP32 alerts are not configured on the server.");
      }
      const providedToken = request.get("x-device-token") || "";
      const expectedBytes = Buffer.from(expectedToken, "utf8");
      const providedBytes = Buffer.from(providedToken, "utf8");
      if (
        expectedBytes.length !== providedBytes.length ||
        !timingSafeEqual(expectedBytes, providedBytes)
      ) {
        throw new ApiError(401, "The ESP32 device token is invalid.");
      }

      const alertType = request.body?.alertType;
      if (
        typeof alertType !== "string" ||
        !["call_staff", "billing", "addons"].includes(alertType)
      ) {
        throw new ApiError(400, "Choose a valid station button alert.");
      }
      const station = text(request.body?.station, "Station", 40);
      await ensureStaffDeviceAlertsSchema();
      await execute(
        `INSERT INTO staff_device_alerts (station, alert_type, created_at)
         VALUES (?, ?, UTC_TIMESTAMP())`,
        [station, alertType],
      );
      response.status(201).json({ ok: true });
    }),
  );

  router.get(
    "/staff/device-alerts",
    staffOnly,
    wrap(async (_request, response) => {
      await ensureStaffDeviceAlertsSchema();
      const alerts = await query(
        `SELECT id, station, alert_type, status, created_at,
                acknowledged_at, acknowledged_by_name
           FROM staff_device_alerts
          WHERE status = 'active'
          ORDER BY created_at DESC, id DESC
          LIMIT 100`,
      );
      response.json({ alerts: alerts.map(mapStaffDeviceAlert) });
    }),
  );

  router.patch(
    "/staff/device-alerts/:id/acknowledge",
    staffOnly,
    wrap(async (request, response) => {
      await ensureStaffDeviceAlertsSchema();
      const id = positiveInt(request.params.id, "alert");
      const user = me(response);
      const [existing] = await query(
        "SELECT id, status FROM staff_device_alerts WHERE id = ?",
        [id],
      );
      if (!existing) throw new ApiError(404, "That station alert no longer exists.");
      if (existing.status === "active") {
        await execute(
          `UPDATE staff_device_alerts
              SET status = 'acknowledged', acknowledged_at = UTC_TIMESTAMP(),
                  acknowledged_by_id = ?, acknowledged_by_name = ?
            WHERE id = ? AND status = 'active'`,
          [user.id, shortName(String(user.full_name)), id],
        );
      }
      const [alert] = await query(
        `SELECT id, station, alert_type, status, created_at,
                acknowledged_at, acknowledged_by_name
           FROM staff_device_alerts WHERE id = ?`,
        [id],
      );
      if (!alert) throw new ApiError(404, "That station alert no longer exists.");
      response.json({ alert: mapStaffDeviceAlert(alert) });
    }),
  );

  // ---- accounts -----------------------------------------------------------
  async function createUser(input: {
    username: string;
    name: string;
    password: string;
    role: "Owner" | "Staff" | "Guest";
    phone?: string | null;
    email?: string | null;
    channel?: VerificationChannel | null;
    dateOfBirth?: string | null;
    address?: string | null;
    idType?: string | null;
    descriptor?: number[] | null;
  }, createdBy?: ActivityActor): Promise<number> {
    const passwordHash = await hashPassword(input.password);
    const face = input.descriptor
      ? encryptFaceDescriptor(config.faceKey, input.descriptor)
      : null;
    try {
      await ensureActivityTable();
      return await transaction(async (connection) => {
        const [result] = await connection.execute<ResultSetHeader>(
          `INSERT INTO users (username, full_name, role, password_hash, phone, email,
             verification_channel, date_of_birth, address, identity_document_type,
             identity_verified, active, face_descriptor_enc)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?)`,
          [
            input.username,
            input.name,
            input.role,
            passwordHash,
            input.phone || null,
            input.email || null,
            input.channel || null,
            input.dateOfBirth || null,
            input.address || null,
            input.idType || null,
            face,
          ],
        );
        const actor = createdBy || {
          id: result.insertId,
          fullName: input.name,
          username: input.username,
          role: input.role,
        };
        const accountType = input.role === "Guest" ? "Customer" : input.role;
        await writeActivity(
          actor,
          "account_created",
          `Created ${accountType} account @${input.username}.`,
          connection,
        );
        return result.insertId;
      });
    } catch (error) {
      if (isDuplicate(error)) {
        const detail = error.sqlMessage || "";
        throw new ApiError(
          409,
          detail.includes("uq_users_phone")
            ? "An account already uses that phone number."
            : detail.includes("uq_users_email")
              ? "An account already uses that email address."
              : "That username is already taken.",
        );
      }
      throw error;
    }
  }

  function readPassword(value: unknown): string {
    if (typeof value !== "string" || value.length < 8) {
      throw new ApiError(400, "Password must be at least 8 characters.");
    }
    if (value.length > 128) throw new ApiError(400, "Password is too long.");
    return value;
  }

  router.get(
    "/auth/username-available",
    wrap(async (request, response) => {
      const username = text(request.query.username, "Username", 64);
      const rows = await query("SELECT 1 FROM users WHERE username = ? LIMIT 1", [username]);
      response.json({ available: rows.length === 0 });
    }),
  );

  router.post(
    "/auth/register",
    identityImageUpload,
    wrap(async (request, response) => {
      const body = request.body || {};
      const username = text(body.username, "Username", 64);
      const name = text(body.name, "Full name", 120).replace(/\s+/g, " ");
      if (!registrationNamePattern.test(name)) {
        throw new ApiError(400, "Enter a valid full name.");
      }
      const password = readPassword(body.password);
      const channel = body.verificationChannel;
      if (channel !== "sms" && channel !== "email") {
        throw new ApiError(400, "Choose SMS or email verification.");
      }
      const phone =
        typeof body.phone === "string" && body.phone.trim()
          ? normalizePhoneContact(body.phone)
          : null;
      const email = normalizeEmailContact(body.email);
      const verifiedContact = channel === "sms" ? phone : email;
      if (!verifiedContact) {
        throw new ApiError(400, "Enter the contact you verified.");
      }
      if (!areDistinctImageHashes(body.frontIdImageHash, body.backIdImageHash)) {
        throw new ApiError(
          400,
          "Upload and process two different sides of your ID before registration.",
        );
      }
      const idType = text(body.identityDocumentType, "ID type", 60);
      if (!ID_TYPES.includes(idType)) {
        throw new ApiError(400, "Choose a supported ID type.");
      }
      if (
        body.dateOfBirth !== undefined &&
        body.dateOfBirth !== null &&
        typeof body.dateOfBirth !== "string"
      ) {
        throw new ApiError(400, "Enter a valid date of birth.");
      }
      const dateOfBirthInput = text(body.dateOfBirth, "Date of birth", 10, false);
      let dateOfBirth: string | null = null;
      if (!dateOfBirthInput) {
        if (idType !== "school_id") {
          throw new ApiError(400, "Date of birth is required.");
        }
      } else {
        const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOfBirthInput);
        const dateStamp = dateMatch
          ? Date.UTC(+dateMatch[1], +dateMatch[2] - 1, +dateMatch[3])
          : NaN;
        const date = new Date(dateStamp);
        if (
          !dateMatch ||
          Number.isNaN(dateStamp) ||
          date.getUTCFullYear() !== +dateMatch[1] ||
          date.getUTCMonth() !== +dateMatch[2] - 1 ||
          date.getUTCDate() !== +dateMatch[3] ||
          dateOfBirthInput > new Date().toISOString().slice(0, 10)
        ) {
          throw new ApiError(400, "Enter a valid date of birth.");
        }
        dateOfBirth = dateMatch[0];
      }
      const address = text(body.address, "Address", 255, false) || null;
      let faceDescriptor: unknown = body.registeredFaceDescriptor;
      if (typeof body.registeredFaceDescriptorBase64 === "string") {
        faceDescriptor =
          parseFaceDescriptorBase64(body.registeredFaceDescriptorBase64);
      } else if (typeof faceDescriptor === "string") {
        try {
          faceDescriptor = JSON.parse(faceDescriptor);
        } catch {
          faceDescriptor = null;
        }
      }
      if (!isFaceDescriptor(faceDescriptor)) {
        throw new ApiError(400, "A verified face scan is required to register.");
      }
      if (
        typeof body.verificationToken !== "string" ||
        !body.verificationToken.trim()
      ) {
        throw new ApiError(400, "Verify your contact before registration.");
      }
      const uploadedImages = request.files as
        | {
            frontIdImage?: Express.Multer.File[];
            backIdImage?: Express.Multer.File[];
          }
        | undefined;
      const frontImage = uploadedImages?.frontIdImage?.[0];
      const backImage = uploadedImages?.backIdImage?.[0];
      if (!frontImage || !backImage) {
        throw new ApiError(400, ID_MISMATCH_MESSAGE);
      }
      await verifyIdentityImages(
        frontImage.buffer,
        frontImage.mimetype,
        backImage.buffer,
        backImage.mimetype,
        idType,
        name,
      );
      const duplicateConditions = ["username = ?", "email = ?"];
      const duplicateParams: unknown[] = [username, email];
      if (phone) {
        duplicateConditions.push("phone = ?");
        duplicateParams.push(phone);
      }
      const existingAccounts = await query(
        `SELECT username, email, phone FROM users
          WHERE ${duplicateConditions.join(" OR ")} LIMIT 3`,
        duplicateParams,
      );
      if (
        existingAccounts.some(
          (account) =>
            String(account.username || "").toLowerCase() ===
            username.toLowerCase(),
        )
      ) {
        throw new ApiError(409, "That username is already taken.");
      }
      if (
        existingAccounts.some(
          (account) =>
            String(account.email || "").toLowerCase() === email.toLowerCase(),
        )
      ) {
        throw new ApiError(409, "An account already uses that email address.");
      }
      if (
        phone &&
        existingAccounts.some(
          (account) => String(account.phone || "") === phone,
        )
      ) {
        throw new ApiError(409, "An account already uses that phone number.");
      }

      // Burns the one-time ticket only after every other check has passed.
      config.verification.consume(body.verificationToken, channel, verifiedContact);

      await createUser({
        username,
        name,
        password,
        role: "Guest",
        phone,
        email,
        channel,
        dateOfBirth,
        address,
        idType,
        descriptor: faceDescriptor,
      });
      response.status(201).json({ registered: true });
    }),
  );

  router.post(
    "/auth/login",
    wrap(async (request, response) => {
      const identifier = text(request.body?.identifier, "Username", 120);
      const password = typeof request.body?.password === "string" ? request.body.password : "";
      const limitKey = `${request.ip}|${identifier.toLowerCase()}`;
      if (loginLimiter.blocked(limitKey)) {
        throw new ApiError(429, "Too many sign-in attempts. Wait a few minutes and try again.");
      }
      const rows = await query(
        `SELECT * FROM users WHERE username = ? OR full_name = ?
         ORDER BY (username = ?) DESC LIMIT 5`,
        [identifier, identifier, identifier],
      );
      let account: Row | null = null;
      for (const row of rows) {
        if (await verifyPassword(password, row.password_hash)) {
          account = row;
          break;
        }
      }
      if (!rows.length) {
        dummyHash ??= hashPassword("dummy-password-for-timing");
        await verifyPassword(password, await dummyHash);
      }
      if (!account) {
        loginLimiter.record(limitKey);
        throw new ApiError(401, "Invalid username or password.");
      }
      if (!account.active || !account.identity_verified) {
        throw new ApiError(
          403,
          "This account is not active. Complete the required verification before signing in.",
        );
      }
      loginLimiter.clear(limitKey);
      if (account.role === "Owner" || account.role === "Staff") {
        await writeActivity(activityActor(account), "sign_in", "Signed in.");
        setSession(response, account.id);
        response.json({ user: publicUser(account) });
        return;
      }
      if (!account.face_descriptor_enc) {
        throw new ApiError(
          403,
          "This account has no saved verified facial data. Contact the salon administrator to enroll this account before signing in.",
        );
      }
      response.clearCookie(SESSION_COOKIE, { path: "/" });
      response.json({
        faceRequired: true,
        pendingToken: signToken(config.sessionSecret, account.id, "face", FACE_TICKET_MS),
      });
    }),
  );

  router.post(
    "/auth/face",
    wrap(async (request, response) => {
      const userId = readToken(config.sessionSecret, request.body?.pendingToken, "face");
      if (!userId) {
        throw new ApiError(401, "Your sign-in step expired. Enter your password again.");
      }
      const descriptor =
        parseFaceDescriptorBase64(request.body?.descriptorBase64) ??
        (isFaceDescriptor(request.body?.descriptor)
          ? request.body.descriptor
          : null);
      if (!descriptor) {
        throw new ApiError(400, "No usable face data was received. Try again.");
      }
      const limitKey = `face:${userId}`;
      if (faceLimiter.blocked(limitKey)) {
        throw new ApiError(429, "Too many face attempts. Sign in again in a few minutes.");
      }
      const rows = await query(
        "SELECT * FROM users WHERE id = ? AND active = 1 AND identity_verified = 1",
        [userId],
      );
      const account = rows[0];
      const stored = account?.face_descriptor_enc
        ? decryptFaceDescriptor(config.faceKey, account.face_descriptor_enc)
        : null;
      if (!account || !stored) {
        throw new ApiError(403, "Registered facial data is unavailable. Contact the salon.");
      }
      if (!isFaceMatch(stored, descriptor, config.faceMatchThreshold ?? 0.6)) {
        faceLimiter.record(limitKey);
        throw new ApiError(
          401,
          "The face did not match the face verified during registration. Adjust the lighting and try again.",
        );
      }
      faceLimiter.clear(limitKey);
      await writeActivity(activityActor(account), "sign_in", "Signed in.");
      setSession(response, account.id);
      response.json({ user: publicUser(account) });
    }),
  );

  router.post(
    "/auth/logout",
    wrap(async (_request, response) => {
      const user = response.locals.user as Row | undefined;
      if (user) {
        try {
          await writeActivity(activityActor(user), "sign_out", "Signed out.");
        } catch (error) {
          response.clearCookie(SESSION_COOKIE, { path: "/" });
          throw error;
        }
      }
      response.clearCookie(SESSION_COOKIE, { path: "/" });
      response.json({ ok: true });
    }),
  );

  router.get("/auth/me", (_request, response) => {
    const user = response.locals.user as Row | undefined;
    response.json({ user: user ? publicUser(user) : null });
  });

  router.get(
    "/users",
    staffOnly,
    wrap(async (_request, response) => {
      const rows = await query("SELECT * FROM users ORDER BY FIELD(role,'Owner','Staff','Guest'), id");
      response.json({ users: rows.map(listedUser) });
    }),
  );

  router.post(
    "/users",
    requireRole("Owner"),
    wrap(async (request, response) => {
      const body = request.body || {};
      const role = body.role === "Staff" ? "Staff" : body.role === "Guest" ? "Guest" : null;
      if (!role) throw new ApiError(400, "Role must be Staff or Guest.");
      const id = await createUser({
        username: text(body.username, "Username", 64),
        name: text(body.name, "Full name", 120),
        password: readPassword(body.password),
        role,
      }, activityActor(me(response)));
      const rows = await query("SELECT * FROM users WHERE id = ?", [id]);
      response.status(201).json({ user: listedUser(rows[0]) });
    }),
  );

  router.get(
    "/activity-log",
    requireRole("Owner"),
    wrap(async (request, response) => {
      await ensureActivityTable();
      const rawSearch = request.query.search;
      if (rawSearch !== undefined && typeof rawSearch !== "string") {
        throw new ApiError(400, "Invalid activity search.");
      }
      const search = text(rawSearch, "Search", 120, false).replace(/^@/, "");
      const roleFilter = request.query.role ?? "all";
      if (
        typeof roleFilter !== "string" ||
        !["all", "Owner", "Staff", "Guest"].includes(roleFilter)
      ) {
        throw new ApiError(400, "Invalid activity role filter.");
      }
      const actionFilter = request.query.action ?? "all";
      const actionGroups: Record<string, ActivityAction[]> = {
        sign_in: ["sign_in"],
        sign_out: ["sign_out"],
        account_changes: [
          "account_created",
          "account_updated",
          "account_deleted",
        ],
        schedule_changes: [
          "schedule_created",
          "schedule_updated",
          "schedule_request",
          "schedule_response",
        ],
      };
      if (
        typeof actionFilter !== "string" ||
        (actionFilter !== "all" && !actionGroups[actionFilter])
      ) {
        throw new ApiError(400, "Invalid activity action filter.");
      }
      const rawPage = request.query.page;
      const requestedPage = rawPage === undefined ? 1 : Number(rawPage);
      if (
        !Number.isInteger(requestedPage) ||
        requestedPage < 1 ||
        requestedPage > 1_000_000
      ) {
        throw new ApiError(400, "Invalid activity page.");
      }
      const conditions: string[] = [];
      const params: unknown[] = [];
      if (search) {
        conditions.push(
          "(al.user_name LIKE ? OR u.username LIKE ? OR al.record_reference LIKE ?)",
        );
        params.push(`%${search}%`, `%${search}%`, `%${search}%`);
      }
      if (roleFilter !== "all") {
        if (roleFilter === "Guest") {
          conditions.push("al.user_role IN (?, ?)");
          params.push("Guest", "Customer");
        } else {
          conditions.push("al.user_role = ?");
          params.push(roleFilter);
        }
      }
      if (actionFilter !== "all") {
        conditions.push("al.activity IN (?)");
        params.push(actionGroups[actionFilter]);
      }
      const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
      const counts = await query(
        `SELECT COUNT(*) AS total
           FROM activity_logs al LEFT JOIN users u ON u.id = al.user_id
           ${where}`,
        params,
      );
      const total = Number(counts[0]?.total || 0);
      const pageSize = 10;
      const page = Math.min(
        requestedPage,
        Math.max(1, Math.ceil(total / pageSize)),
      );
      const rows = await query(
        `SELECT al.id, al.user_id, al.user_name, al.user_role, al.activity,
                al.record_reference, al.created_at, u.username AS current_username
           FROM activity_logs al LEFT JOIN users u ON u.id = al.user_id
           ${where}
          ORDER BY al.created_at DESC, al.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, (page - 1) * pageSize],
      );
      response.json({
        activities: rows.map((row) => {
          const reference = parseActivityReference(row.record_reference);
          return {
            id: String(row.id),
            fullName: row.user_name,
            username: reference.username || String(row.current_username || ""),
            role: row.user_role === "Customer" ? "Guest" : row.user_role,
            action: row.activity,
            description: reference.description,
            timestamp: activityTimestamp(String(row.created_at)),
          };
        }),
        page,
        pageSize,
        total,
        timeZone: config.timeZone,
      });
    }),
  );

  // ---- services -----------------------------------------------------------
  router.get(
    "/services",
    wrap(async (_request, response) => {
      const user = response.locals.user as Row | undefined;
      const staffy = user && (user.role === "Owner" || user.role === "Staff");
      const rows = await query(
        `SELECT * FROM services ${staffy ? "" : "WHERE active = 1"} ORDER BY id`,
      );
      response.json({ services: rows.map(serviceJson) });
    }),
  );

  router.post(
    "/services",
    staffOnly,
    receiveServiceImage,
    wrap(async (request, response) => {
      const body = request.body || {};
      const price = Number(body.price);
      if (!Number.isFinite(price) || price < 0 || price > 1_000_000) {
        throw new ApiError(400, "Price must be a number, 0 or higher.");
      }
      let uploadedImage: { imageUrl: string; filename: string } | null = null;
      try {
        if (request.file) uploadedImage = await saveServiceImage(request.file);
        const result = await execute(
          "INSERT INTO services (title, description, price, image_url) VALUES (?, ?, ?, ?)",
          [
            text(body.title, "Title", 120),
            text(body.desc, "Description", 500),
            round2(price),
            uploadedImage?.imageUrl ??
              validImageUrl(text(body.img, "Image", 500, false)),
          ],
        );
        const rows = await query("SELECT * FROM services WHERE id = ?", [result.insertId]);
        response.status(201).json({ service: serviceJson(rows[0]) });
      } catch (error) {
        if (uploadedImage) {
          try {
            await removeServiceImage(uploadedImage.filename);
          } catch (cleanupError) {
            console.error("Could not remove an unused service photo.", cleanupError);
          }
        }
        if (isDuplicate(error)) {
          throw new ApiError(409, "A service with that title already exists.");
        }
        throw error;
      }
    }),
  );

  router.post(
    "/services/bulk",
    staffOnly,
    wrap(async (request, response) => {
      const ids: unknown[] = Array.isArray(request.body?.ids) ? request.body.ids : [];
      if (!ids.length || ids.length > 200) throw new ApiError(400, "Select some services first.");
      await execute("UPDATE services SET active = ? WHERE id IN (?)", [
        request.body.active ? 1 : 0,
        ids.map((id) => positiveInt(id)),
      ]);
      response.json({ ok: true });
    }),
  );

  router.patch(
    "/services/:id",
    staffOnly,
    receiveServiceImage,
    wrap(async (request, response) => {
      const id = positiveInt(request.params.id);
      const body = request.body || {};
      let uploadedImage: { imageUrl: string; filename: string } | null = null;
      let previousImageUrl = "";
      let nextImageUrl = "";
      let updatedService: Row | undefined;
      try {
        if (request.file) uploadedImage = await saveServiceImage(request.file);
        const existingRows = await query(
          "SELECT image_url FROM services WHERE id = ?",
          [id],
        );
        if (!existingRows.length) {
          throw new ApiError(404, "That service no longer exists.");
        }
        previousImageUrl = String(existingRows[0].image_url || "");
        nextImageUrl = previousImageUrl;
        const sets: string[] = [];
        const params: unknown[] = [];
        if (body.title !== undefined) {
          sets.push("title = ?");
          params.push(text(body.title, "Title", 120));
        }
        if (body.price !== undefined) {
          const price = Number(body.price);
          if (body.price === "" || !Number.isFinite(price) || price < 0 || price > 1_000_000) {
            throw new ApiError(400, "Price must be a number, 0 or higher.");
          }
          sets.push("price = ?");
          params.push(round2(price));
        }
        if (body.desc !== undefined) {
          sets.push("description = ?");
          params.push(text(body.desc, "Description", 500));
        }
        if (body.active !== undefined) {
          sets.push("active = ?");
          params.push(body.active ? 1 : 0);
        }
        if (uploadedImage) {
          nextImageUrl = uploadedImage.imageUrl;
          sets.push("image_url = ?");
          params.push(nextImageUrl);
        } else if (body.img !== undefined) {
          nextImageUrl = validImageUrl(text(body.img, "Image", 500, false));
          sets.push("image_url = ?");
          params.push(nextImageUrl);
        }
        if (!sets.length) throw new ApiError(400, "Nothing to update.");

        await execute(`UPDATE services SET ${sets.join(", ")} WHERE id = ?`, [
          ...params,
          id,
        ]);
        const rows = await query("SELECT * FROM services WHERE id = ?", [id]);
        updatedService = rows[0];
        if (!updatedService) {
          throw new ApiError(404, "That service no longer exists.");
        }
      } catch (error) {
        if (uploadedImage) {
          try {
            await removeServiceImage(uploadedImage.filename);
          } catch (cleanupError) {
            console.error("Could not remove an unused service photo.", cleanupError);
          }
        }
        if (isDuplicate(error)) {
          throw new ApiError(409, "A service with that title already exists.");
        }
        throw error;
      }

      if (previousImageUrl !== nextImageUrl) {
        const previousFilename = /^\/uploads\/services\/([^/]+)$/.exec(
          previousImageUrl,
        )?.[1];
        if (previousFilename) {
          try {
            await removeServiceImage(previousFilename);
          } catch (error) {
            console.error("Could not remove the replaced service photo.", error);
          }
        }
      }
      response.json({ service: serviceJson(updatedService) });
    }),
  );

  router.delete(
    "/services/:id",
    staffOnly,
    wrap(async (request, response) => {
      await execute("DELETE FROM services WHERE id = ?", [positiveInt(request.params.id)]);
      response.json({ ok: true });
    }),
  );

  // ---- coupons -------------------------------------------------------------
  router.get(
    "/coupons",
    requireRole("Guest"),
    wrap(async (_request, response) => {
      await ensureCouponSchema();
      const user = me(response);
      const [offers, redemptions] = await Promise.all([
        query(
          `SELECT id, code, title, description, discount_percent, active
             FROM coupons WHERE active = 1 ORDER BY created_at DESC, id DESC`,
        ),
        query(
          "SELECT id FROM coupon_redemptions WHERE customer_id = ? LIMIT 1",
          [user.id],
        ),
      ]);
      const hasRedeemed = redemptions.length > 0;
      response.json({
        offers: offers.map(couponJson),
        hasRedeemed,
        message: hasRedeemed ? COUPON_ALREADY_REDEEMED_MESSAGE : "",
      });
    }),
  );

  router.get(
    "/coupons/manage",
    requireRole("Owner"),
    wrap(async (_request, response) => {
      await ensureCouponSchema();
      const offers = await query(
        `SELECT id, code, title, description, discount_percent, active
           FROM coupons ORDER BY created_at DESC, id DESC`,
      );
      response.json({ offers: offers.map(couponJson) });
    }),
  );

  router.post(
    "/coupons",
    requireRole("Owner"),
    wrap(async (request, response) => {
      await ensureCouponSchema();
      const offer = couponInput(request.body);
      let result: ResultSetHeader;
      try {
        result = await execute(
          `INSERT INTO coupons
            (code, title, description, discount_percent, active)
           VALUES (?, ?, ?, ?, ?)`,
          [
            offer.code,
            offer.title,
            offer.description,
            offer.discountPercent,
            offer.active ? 1 : 0,
          ],
        );
      } catch (error) {
        if (isDuplicate(error)) {
          throw new ApiError(409, "That coupon code is already in use.");
        }
        throw error;
      }
      const [saved] = await query(
        `SELECT id, code, title, description, discount_percent, active
           FROM coupons WHERE id = ?`,
        [result.insertId],
      );
      response.status(201).json({ offer: couponJson(saved) });
    }),
  );

  router.patch(
    "/coupons/:id",
    requireRole("Owner"),
    wrap(async (request, response) => {
      await ensureCouponSchema();
      const id = positiveInt(request.params.id, "offer");
      const offer = couponInput(request.body);
      const [existing] = await query("SELECT id FROM coupons WHERE id = ?", [id]);
      if (!existing) throw new ApiError(404, "That offer no longer exists.");
      try {
        await execute(
          `UPDATE coupons
              SET code = ?, title = ?, description = ?,
                  discount_percent = ?, active = ?
            WHERE id = ?`,
          [
            offer.code,
            offer.title,
            offer.description,
            offer.discountPercent,
            offer.active ? 1 : 0,
            id,
          ],
        );
      } catch (error) {
        if (isDuplicate(error)) {
          throw new ApiError(409, "That coupon code is already in use.");
        }
        throw error;
      }
      const [saved] = await query(
        `SELECT id, code, title, description, discount_percent, active
           FROM coupons WHERE id = ?`,
        [id],
      );
      response.json({ offer: couponJson(saved) });
    }),
  );

  // ---- bookings & payments -------------------------------------------------
  async function loadBookings(where: string, params: unknown[]): Promise<Record<string, unknown>[]> {
    const rows = await query(
      `SELECT b.* FROM bookings b ${where} ORDER BY b.id DESC`,
      params,
    );
    if (!rows.length) return [];
    const bookingIds = rows.map((row) => row.id);
    const [items, paymentRows] = await Promise.all([
      query(
      "SELECT booking_id, title, unit_price, is_addon FROM booking_items WHERE booking_id IN (?) ORDER BY id",
        [bookingIds],
      ),
      query(
        `SELECT p.id, p.booking_id, p.method, p.received, p.change_amount,
                p.receipt_no, p.proof_path, p.paid_at, p.processed_by,
                u.full_name AS verifier_name
           FROM payments p LEFT JOIN users u ON u.id = p.processed_by
          WHERE p.booking_id IN (?) ORDER BY p.paid_at, p.id`,
        [bookingIds],
      ),
    ]);
    const byBooking = new Map<number, Row[]>();
    for (const item of items) {
      byBooking.set(item.booking_id, [...(byBooking.get(item.booking_id) || []), item]);
    }
    const paymentsByBooking = new Map<number, Row[]>();
    for (const payment of paymentRows) {
      paymentsByBooking.set(
        payment.booking_id,
        [...(paymentsByBooking.get(payment.booking_id) || []), payment],
      );
    }
    return rows.map((row) => {
      const list = byBooking.get(row.id) || [];
      const bookingPayments = paymentsByBooking.get(row.id) || [];
      const main = list.find((item) => !item.is_addon);
      const originalTotal = round2(
        list.reduce((sum, item) => sum + Number(item.unit_price), 0),
      );
      const discountAmount = round2(Number(row.discount_amount || 0));
      const total = round2(Math.max(0, originalTotal - discountAmount));
      let paidToDate = 0;
      const payments = bookingPayments.map((payment, index) => {
        const amount = round2(
          Number(payment.received) - Number(payment.change_amount),
        );
        paidToDate = round2(paidToDate + amount);
        const isDownpayment = index === 0 && Boolean(row.payment_proof_path);
        return {
          id: Number(payment.id),
          amount,
          received: Number(payment.received),
          change: Number(payment.change_amount),
          remainingBalance: round2(Math.max(0, total - paidToDate)),
          kind: isDownpayment
            ? "Downpayment"
            : index === 0
              ? "Payment"
              : "Balance payment",
          method: payment.method,
          paidAt: salonTime(payment.paid_at),
          paidDate: salonDate(utcToDate(payment.paid_at)),
          receipt: payment.receipt_no,
          referenceNo: isDownpayment ? row.reference_no || "" : "",
          processedBy: payment.verifier_name || "",
          verifiedBy: payment.verifier_name || "",
          hasProof: Boolean(payment.proof_path),
        };
      });
      const collected = round2(
        payments.reduce((sum, payment) => sum + payment.amount, 0),
      );
      const paymentStatus =
        collected >= total && total > 0
          ? "paid"
          : collected > 0
            ? "partial_paid"
            : row.payment_status;
      const lastPayment = bookingPayments[bookingPayments.length - 1];
      const booking: Record<string, unknown> = {
        id: row.id,
        customer: row.customer_name,
        service: main ? main.title : "(removed service)",
        addons: list.filter((item) => item.is_addon).map((item) => item.title),
        station: row.station,
        date: row.booking_date,
        appointmentDate: row.appointment_date
          ? String(row.appointment_date).slice(0, 10)
          : "",
        appointmentTime: row.appointment_time
          ? String(row.appointment_time).slice(0, 5)
          : "",
        status: row.status,
        time: salonTime(row.requested_at),
        handledBy: row.handled_by_name || "",
        cancellationReason: row.cancellation_reason || "",
        hasRefundProof: Boolean(row.refund_proof_path),
        seen: Boolean(row.seen),
        toasted: Boolean(row.toasted),
        paySeen: Boolean(row.pay_seen),
        payToasted: Boolean(row.pay_toasted),
        statusNotificationHidden: Boolean(row.status_notification_hidden),
        paymentNotificationHidden: Boolean(row.payment_notification_hidden),
        sample: Boolean(row.is_sample),
        bookingType: row.booking_type,
        downpaymentAmount: Number(row.downpayment_amount),
        hasPaymentProof: Boolean(row.payment_proof_path),
        originalTotal,
        discountPercent: Number(row.discount_percent || 0),
        discountAmount,
        couponCode: row.coupon_code || "",
        couponTitle: row.coupon_title || "",
        referenceNo: row.reference_no || "",
        paymentMethod: row.payment_method || "",
        paymentStatus,
        paymentVerifiedAt: row.payment_verified_at
          ? salonTime(row.payment_verified_at)
          : "",
        collected,
        balance: round2(Math.max(0, total - collected)),
        paid: paymentStatus === "paid",
        total,
        payments,
      };
      if (lastPayment) {
        Object.assign(booking, {
          method: lastPayment.method,
          received: collected,
          change: lastPayment.change_amount,
          paidAt: salonTime(lastPayment.paid_at),
          paidDate: salonDate(utcToDate(lastPayment.paid_at)),
          receipt: lastPayment.receipt_no,
        });
      }
      return booking;
    });
  }

  router.get(
    "/bookings/availability",
    requireRole("Guest"),
    wrap(async (request, response) => {
      await ensureBookingPayments();
      const dateQuery = request.query.date;
      if (dateQuery !== undefined && typeof dateQuery !== "string") {
        throw new ApiError(400, "Choose a valid appointment date.");
      }
      const today = salonDate();
      const date = dateQuery || today;
      if (!isValidAppointmentDate(date) || date < today) {
        throw new ApiError(400, "Choose today or a future appointment date.");
      }
      if (!(await serviceStationIsActive())) {
        response.json({ today, date, stationActive: false, slots: [] });
        return;
      }
      const [scheduleRows, reservationRows] = await Promise.all([
        query(
          `SELECT s.work_days, s.start_time, s.end_time, s.station
             FROM staff_schedules s
             JOIN users u ON u.id = s.user_id
            WHERE u.role = 'Staff' AND u.active = 1`,
        ),
        query(
          `SELECT appointment_time, station
             FROM bookings
            WHERE appointment_date = ? AND status IN ('Pending','Accepted')`,
          [date],
        ),
      ]);
      const slots = getAppointmentSlots(
        date,
        today,
        salonClock(),
        scheduleRows.map((row) => ({
          workDays: String(row.work_days || ""),
          startTime: String(row.start_time),
          endTime: String(row.end_time),
          station: SERVICE_STATION_NAME,
        })),
        reservationRows.map((row) => ({
          time: String(row.appointment_time || ""),
          station: SERVICE_STATION_NAME,
        })),
      );
      response.json({
        today,
        date,
        stationActive: true,
        slots: slots.map(({ time, available, reason }) => ({
          time,
          available,
          reason: reason || "",
        })),
      });
    }),
  );

  router.get(
    "/bookings",
    requireRole("Owner", "Staff", "Guest"),
    wrap(async (_request, response) => {
      await ensureBookingPayments();
      const user = me(response);
      const bookings =
        user.role === "Guest"
          ? await loadBookings("WHERE b.customer_id = ?", [user.id])
          : await loadBookings("", []);
      response.json({ bookings });
    }),
  );

  router.post(
    "/bookings",
    requireRole("Guest"),
    receiveReceipt,
    wrap(async (request, response) => {
      const user = me(response);
      const verifyOnly = request.body?.verifyOnly === "true";
      const serviceId = positiveInt(request.body?.serviceId, "service");
      const requestedCouponId = request.body?.couponId;
      const couponId =
        requestedCouponId === undefined || requestedCouponId === ""
          ? null
          : positiveInt(requestedCouponId, "coupon");
      const method = request.body?.paymentMethod;
      if (!ONLINE_PAYMENT_METHODS.includes(method)) {
        throw new ApiError(400, "Choose GCash, Maya, or bank transfer.");
      }
      const receiptFile = request.file;
      if (!receiptFile) {
        throw new ApiError(400, "Upload your proof of payment before booking.");
      }
      let appointmentDate = "";
      let appointmentTime = "";
      if (!verifyOnly) {
        if (request.body?.amountVisible !== "true") {
          throw new ApiError(
            400,
            "Confirm that the payment amount is clearly visible in the receipt image.",
          );
        }
        appointmentDate = text(
          request.body?.appointment_date,
          "Appointment date",
          10,
        );
        appointmentTime = text(
          request.body?.appointment_time,
          "Appointment time",
          5,
        );
        if (!isValidAppointmentDate(appointmentDate) || appointmentDate < salonDate()) {
          throw new ApiError(400, "Choose today or a future appointment date.");
        }
        if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(appointmentTime)) {
          throw new ApiError(400, "Choose an available appointment time.");
        }
      }
      let rawAddons: unknown[] = [];
      if (Array.isArray(request.body?.addonIds)) {
        rawAddons = request.body.addonIds;
      } else if (typeof request.body?.addonIds === "string") {
        try {
          const parsed: unknown = JSON.parse(request.body.addonIds);
          if (!Array.isArray(parsed)) throw new Error("not an array");
          rawAddons = parsed;
        } catch {
          throw new ApiError(400, "Invalid selected add-ons.");
        }
      }
      const addonIds = [...new Set(rawAddons.map((id) => positiveInt(id, "add-on")))].filter(
        (id) => id !== serviceId,
      );
      if (addonIds.length > 10) throw new ApiError(400, "Too many add-ons.");
      const referenceNo =
        text(request.body?.referenceNo, "Reference number", 100, false) || null;
      await ensureBookingPayments();
      const ids = [serviceId, ...addonIds];
      const services = await query(
        "SELECT id, title, price FROM services WHERE id IN (?) AND active = 1",
        [ids],
      );
      if (services.length !== ids.length) {
        throw new ApiError(400, "One of the selected services is no longer available.");
      }
      const originalTotal = round2(
        services.reduce((sum, service) => sum + Number(service.price), 0),
      );
      let selectedCoupon: Row | undefined;
      let discountTotals = calculateDiscountTotals(originalTotal, 0);
      if (couponId !== null) {
        const [offer] = await query(
          `SELECT id, code, title, discount_percent
             FROM coupons WHERE id = ? AND active = 1`,
          [couponId],
        );
        if (!offer) {
          throw new ApiError(400, "That offer is no longer available.");
        }
        selectedCoupon = offer;
        const [priorRedemption] = await query(
          "SELECT id FROM coupon_redemptions WHERE customer_id = ? LIMIT 1",
          [user.id],
        );
        if (priorRedemption) {
          throw new ApiError(409, COUPON_ALREADY_REDEEMED_MESSAGE);
        }
        discountTotals = calculateDiscountTotals(
          originalTotal,
          Number(offer.discount_percent),
        );
        if (discountTotals.discountAmount <= 0) {
          throw new ApiError(400, "This offer does not reduce the selected services total.");
        }
      }
      if (discountTotals.total <= 0 || discountTotals.downpayment <= 0) {
        throw new ApiError(400, "The selected services do not have a payable total.");
      }
      const verifyReceiptForCustomer = async (): Promise<void> => {
        const key = String(user.id);
        if (receiptOcrLimiter.blocked(key)) {
          throw new ApiError(
            429,
            "Too many receipt verification attempts. Please wait before trying again.",
          );
        }
        receiptOcrLimiter.record(key);
        await verifyBookingReceiptAmount(receiptFile, discountTotals.downpayment);
      };
      if (verifyOnly) {
        await verifyReceiptForCustomer();
        response.json({ receiptVerified: true });
        return;
      }
      const paymentSettings = await loadPaymentSettings();
      if (!paymentSettings.instructions.trim()) {
        throw new ApiError(
          503,
          "Salon payment instructions are not configured.",
        );
      }
      if (
        method === "GCash" &&
        (!paymentSettings.gcashMobileNumber.trim() ||
          !paymentSettings.gcashAccountName.trim())
      ) {
        throw new ApiError(
          503,
          "GCash mobile number and account name must be configured by the salon.",
        );
      }
      await verifyReceiptForCustomer();
      const receiptFilename = await saveReceipt(receiptFile);
      let bookingId: number;
      try {
        bookingId = await transaction(async (connection) => {
          if (couponId !== null) {
            await connection.query<Row[]>(
              "SELECT id FROM users WHERE id = ? FOR UPDATE",
              [user.id],
            );
            const [redemptions] = await connection.query<Row[]>(
              `SELECT id FROM coupon_redemptions
                WHERE customer_id = ? LIMIT 1 FOR UPDATE`,
              [user.id],
            );
            if (redemptions.length) {
              throw new ApiError(409, COUPON_ALREADY_REDEEMED_MESSAGE);
            }
            const [lockedOffers] = await connection.query<Row[]>(
              `SELECT id, code, title, discount_percent FROM coupons
                WHERE id = ? AND active = 1 FOR UPDATE`,
              [couponId],
            );
            const lockedOffer = lockedOffers[0];
            if (!lockedOffer) {
              throw new ApiError(409, "That offer is no longer available.");
            }
            if (
              Number(lockedOffer.discount_percent) !==
              Number(selectedCoupon?.discount_percent)
            ) {
              throw new ApiError(
                409,
                "The offer changed while you were checking out. Select it again and verify your receipt.",
              );
            }
            selectedCoupon = lockedOffer;
          }
          if (!(await lockServiceStation(connection))) {
            throw new ApiError(
              409,
              "The salon service station is inactive. New appointments are temporarily unavailable.",
            );
          }
          const [scheduleRows] = await connection.query<Row[]>(
            `SELECT s.work_days, s.start_time, s.end_time, s.station
               FROM staff_schedules s
               JOIN users u ON u.id = s.user_id
              WHERE u.role = 'Staff' AND u.active = 1
              ORDER BY s.user_id FOR UPDATE`,
          );
          const [reservationRows] = await connection.query<Row[]>(
            `SELECT appointment_time, station FROM bookings
              WHERE appointment_date = ? AND status IN ('Pending','Accepted')
              ORDER BY id FOR UPDATE`,
            [appointmentDate],
          );
          const appointmentSlot = getAppointmentSlots(
            appointmentDate,
            salonDate(),
            salonClock(),
            scheduleRows.map((row) => ({
              workDays: String(row.work_days || ""),
              startTime: String(row.start_time),
              endTime: String(row.end_time),
              station: SERVICE_STATION_NAME,
            })),
            reservationRows.map((row) => ({
              time: String(row.appointment_time || ""),
              station: SERVICE_STATION_NAME,
            })),
          ).find((slot) => slot.time === appointmentTime);
          if (!appointmentSlot?.available || !appointmentSlot.station) {
            throw new ApiError(
              409,
              "That appointment time is no longer available. Choose another time.",
            );
          }
          const [created] = await connection.query<ResultSetHeader>(
            `INSERT INTO bookings
              (customer_id, customer_name, station, booking_type, downpayment_amount,
               payment_proof_path, reference_no, payment_method, payment_status,
               coupon_offer_id, coupon_code, coupon_title, discount_percent, discount_amount,
               booking_date, appointment_date, appointment_time, requested_at)
             VALUES (?, ?, ?, 'online', ?, ?, ?, ?, 'for_verification',
                     ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
            [
              user.id,
              user.full_name,
              appointmentSlot.station,
              discountTotals.downpayment,
              receiptFilename,
              referenceNo,
              method,
              selectedCoupon ? couponId : null,
              selectedCoupon ? selectedCoupon.code : null,
              selectedCoupon ? selectedCoupon.title : null,
              discountTotals.discountPercent,
              discountTotals.discountAmount,
              salonDate(),
              appointmentDate,
              appointmentTime,
            ],
          );
          const rows = ids.map((id, index) => {
            const service = services.find((item) => item.id === id) as Row;
            return [
              created.insertId,
              service.id,
              service.title,
              service.price,
              index === 0 ? 0 : 1,
            ];
          });
          await connection.query(
            "INSERT INTO booking_items (booking_id, service_id, title, unit_price, is_addon) VALUES ?",
            [rows],
          );
          if (selectedCoupon && couponId !== null) {
            await connection.query(
              `INSERT INTO coupon_redemptions
                (customer_id, coupon_id, booking_id, coupon_code, coupon_title,
                 discount_percent, original_total, discount_amount)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                user.id,
                couponId,
                created.insertId,
                selectedCoupon.code,
                selectedCoupon.title,
                discountTotals.discountPercent,
                discountTotals.originalTotal,
                discountTotals.discountAmount,
              ],
            );
          }
          return created.insertId;
        });
      } catch (error) {
        await removeReceipt(receiptFilename);
        if (isDuplicateKey(error, "uq_coupon_redemptions_customer")) {
          throw new ApiError(409, COUPON_ALREADY_REDEEMED_MESSAGE);
        }
        throw error;
      }
      const [booking] = await loadBookings("WHERE b.id = ?", [bookingId]);
      response.status(201).json({ booking });
    }),
  );

  router.get(
    "/bookings/:id/receipt",
    staffOnly,
    wrap(async (request, response) => {
      await ensureBookingPayments();
      const id = positiveInt(request.params.id);
      const [booking] = await query(
        "SELECT payment_proof_path FROM bookings WHERE id = ?",
        [id],
      );
      if (!booking || !booking.payment_proof_path) {
        throw new ApiError(404, "No receipt is available for this booking.");
      }
      await sendStoredReceipt(response, String(booking.payment_proof_path));
    }),
  );

  router.get(
    "/bookings/:id/payments/:paymentId/receipt",
    staffOnly,
    wrap(async (request, response) => {
      await ensureBookingPayments();
      const bookingId = positiveInt(request.params.id);
      const paymentId = positiveInt(request.params.paymentId, "payment");
      const [payment] = await query(
        "SELECT proof_path FROM payments WHERE id = ? AND booking_id = ?",
        [paymentId, bookingId],
      );
      if (!payment || !payment.proof_path) {
        throw new ApiError(404, "No attached receipt is available for this payment.");
      }
      await sendStoredReceipt(response, String(payment.proof_path));
    }),
  );

  router.get(
    "/bookings/:id/refund-proof",
    requireRole("Owner", "Staff", "Guest"),
    wrap(async (request, response) => {
      await ensureBookingPayments();
      const id = positiveInt(request.params.id);
      const user = me(response);
      const [booking] = await query(
        "SELECT customer_id, refund_proof_path FROM bookings WHERE id = ?",
        [id],
      );
      if (
        !booking ||
        !booking.refund_proof_path ||
        (user.role === "Guest" && Number(booking.customer_id) !== Number(user.id))
      ) {
        throw new ApiError(404, "No refund proof is available for this booking.");
      }
      await sendStoredReceipt(response, String(booking.refund_proof_path));
    }),
  );

  router.post(
    "/bookings/walk-in",
    staffOnly,
    wrap(async (request, response) => {
      await ensureBookingPayments();
      const user = me(response);
      const customerName = text(request.body?.customerName, "Customer name", 120);
      const serviceId = positiveInt(request.body?.serviceId, "service");
      const rawAddons: unknown[] = Array.isArray(request.body?.addonIds)
        ? request.body.addonIds
        : [];
      const addonIds = [...new Set(rawAddons.map((value) => positiveInt(value, "add-on")))]
        .filter((id) => id !== serviceId);
      if (addonIds.length > 10) throw new ApiError(400, "Too many add-ons.");
      const ids = [serviceId, ...addonIds];
      const services = await query(
        "SELECT id, title, price FROM services WHERE id IN (?) AND active = 1",
        [ids],
      );
      if (services.length !== ids.length) {
        throw new ApiError(400, "One of the selected services is no longer available.");
      }
      const bookingId = await transaction(async (connection) => {
        if (!(await lockServiceStation(connection))) {
          throw new ApiError(
            409,
            "The salon service station is inactive. New service assignments are temporarily unavailable.",
          );
        }
        const [created] = await connection.query<ResultSetHeader>(
          `INSERT INTO bookings
            (customer_name, station, status, booking_type, payment_status, booking_date,
             requested_at, handled_by_id, handled_by_name, decided_at)
           VALUES (?, ?, 'Accepted', 'walk_in', 'unpaid', ?, UTC_TIMESTAMP(), ?, ?, UTC_TIMESTAMP())`,
          [
            customerName,
            SERVICE_STATION_NAME,
            salonDate(),
            user.id,
            shortName(user.full_name),
          ],
        );
        const rows = ids.map((id, index) => {
          const service = services.find((item) => item.id === id) as Row;
          return [
            created.insertId,
            service.id,
            service.title,
            service.price,
            index === 0 ? 0 : 1,
          ];
        });
        await connection.query(
          "INSERT INTO booking_items (booking_id, service_id, title, unit_price, is_addon) VALUES ?",
          [rows],
        );
        return created.insertId;
      });
      const [booking] = await loadBookings("WHERE b.id = ?", [bookingId]);
      response.status(201).json({ booking });
    }),
  );

  router.post(
    "/bookings/flags",
    requireRole("Guest"),
    wrap(async (request, response) => {
      await ensureBookingPayments();
      const user = me(response);
      const body = request.body || {};
      if (body.markSeen) {
        await execute("UPDATE bookings SET seen = 1, pay_seen = 1 WHERE customer_id = ?", [user.id]);
      }
      const updates = [
        ["statusReadIds", "seen = 1"],
        ["paymentReadIds", "pay_seen = 1"],
        ["statusHiddenIds", "status_notification_hidden = 1, seen = 1"],
        ["paymentHiddenIds", "payment_notification_hidden = 1, pay_seen = 1"],
      ] as const;
      for (const [field, assignments] of updates) {
        const values: unknown[] = Array.isArray(body[field]) ? body[field] : [];
        const ids = [...new Set(values.map((id) => positiveInt(id)))];
        if (ids.length) {
          await execute(
            `UPDATE bookings SET ${assignments} WHERE customer_id = ? AND id IN (?)`,
            [user.id, ids],
          );
        }
      }
      for (const [field, column] of [
        ["toasted", "toasted"],
        ["payToasted", "pay_toasted"],
      ] as const) {
        const ids: unknown[] = Array.isArray(body[field]) ? body[field] : [];
        if (ids.length) {
          await execute(`UPDATE bookings SET ${column} = 1 WHERE customer_id = ? AND id IN (?)`, [
            user.id,
            ids.map((id) => positiveInt(id)),
          ]);
        }
      }
      response.json({ ok: true });
    }),
  );

  router.patch(
    "/bookings/:id/decision",
    staffOnly,
    receiveRefundProof,
    wrap(async (request, response) => {
      await ensureBookingPayments();
      const id = positiveInt(request.params.id);
      const status = request.body?.status;
      if (
        status !== "Accepted" &&
        status !== "Rejected" &&
        status !== "Cancelled"
      ) {
        throw new ApiError(
          400,
          "Status must be Accepted, Rejected, or Cancelled.",
        );
      }
      let cancellationReason: string | null = null;
      let refundProofFilename: string | null = null;
      if (status === "Rejected" || status === "Cancelled") {
        cancellationReason = text(
          request.body?.cancellationReason,
          "Cancellation reason",
          1000,
        );
        if (!request.file) {
          throw new ApiError(400, "Upload an image showing the customer refund.");
        }
        refundProofFilename = await saveReceipt(request.file);
      }
      const user = me(response);
      try {
        await transaction(async (connection) => {
          const [rows] = await connection.query<Row[]>(
            "SELECT status, booking_type, payment_status, payment_proof_path, payment_verified_at FROM bookings WHERE id = ? FOR UPDATE",
            [id],
          );
          const booking = rows[0];
          if (!booking) throw new ApiError(404, "That booking no longer exists.");
          if (booking.status !== "Pending") {
            throw new ApiError(409, "That request was already decided.");
          }
          if (
            status === "Accepted" &&
            !(await lockServiceStation(connection))
          ) {
            throw new ApiError(
              409,
              "The salon service station is inactive. This service request cannot be assigned yet.",
            );
          }
          if (
            status === "Accepted" &&
            booking.booking_type === "online" &&
            (!booking.payment_proof_path ||
              !["partial_paid", "paid"].includes(booking.payment_status) ||
              !booking.payment_verified_at)
          ) {
            throw new ApiError(
              409,
              "Verify the online booking's receipt before accepting it.",
            );
          }
          await connection.query(
            `UPDATE bookings SET status = ?, handled_by_id = ?, handled_by_name = ?,
                    cancellation_reason = ?, refund_proof_path = ?,
                    decided_at = UTC_TIMESTAMP(), seen = 0, toasted = 0,
                    status_notification_hidden = 0
              WHERE id = ?`,
            [
              status,
              user.id,
              shortName(user.full_name),
              cancellationReason,
              refundProofFilename,
              id,
            ],
          );
        });
      } catch (error) {
        await removeReceipt(refundProofFilename);
        throw error;
      }
      const [booking] = await loadBookings("WHERE b.id = ?", [id]);
      response.json({ booking });
    }),
  );

  router.post(
    "/bookings/:id/verify-receipt",
    staffOnly,
    wrap(async (request, response) => {
      await ensureBookingPayments();
      const id = positiveInt(request.params.id);
      const user = me(response);
      await transaction(async (connection) => {
        const [rows] = await connection.query<Row[]>(
          `SELECT booking_type, status, payment_status, payment_proof_path,
                  payment_method, downpayment_amount, discount_amount
             FROM bookings WHERE id = ? FOR UPDATE`,
          [id],
        );
        const booking = rows[0];
        if (!booking) throw new ApiError(404, "That booking no longer exists.");
        if (
          booking.booking_type !== "online" ||
          booking.status !== "Pending" ||
          booking.payment_status !== "for_verification" ||
          !booking.payment_proof_path
        ) {
          throw new ApiError(409, "This booking has no receipt awaiting verification.");
        }
        try {
          await readFile(
            resolve(receiptDirectory, basename(String(booking.payment_proof_path))),
          );
        } catch (error) {
          if (
            error instanceof Error &&
            "code" in error &&
            error.code === "ENOENT"
          ) {
            throw new ApiError(
              409,
              "The uploaded receipt is no longer available. Ask the customer to upload it again.",
            );
          }
          throw error;
        }
        const [sumRows] = await connection.query<Row[]>(
          "SELECT COALESCE(SUM(unit_price), 0) AS total FROM booking_items WHERE booking_id = ?",
          [id],
        );
        const total = round2(
          Number(sumRows[0].total) - Number(booking.discount_amount || 0),
        );
        const downpayment = round2(total * 0.2);
        if (total <= 0 || downpayment <= 0) {
          throw new ApiError(400, "The booking has no valid downpayment amount.");
        }
        await connection.query(
          `INSERT INTO payments
            (booking_id, method, total, received, change_amount, receipt_no, processed_by, paid_at)
           VALUES (?, ?, ?, ?, 0, ?, ?, UTC_TIMESTAMP())`,
          [
            id,
            booking.payment_method,
            total,
            downpayment,
            makePaymentReceiptNo(id),
            user.id,
          ],
        );
        await connection.query(
          `UPDATE bookings SET downpayment_amount = ?, payment_status = ?,
                  payment_verified_at = UTC_TIMESTAMP(), payment_verified_by_id = ?,
                  pay_seen = 0, pay_toasted = 0,
                  payment_notification_hidden = 0
            WHERE id = ?`,
          [
            downpayment,
            downpayment >= total ? "paid" : "partial_paid",
            user.id,
            id,
          ],
        );
      });
      const [booking] = await loadBookings("WHERE b.id = ?", [id]);
      response.json({ booking });
    }),
  );

  router.post(
    "/bookings/:id/payment",
    staffOnly,
    receivePaymentProof,
    wrap(async (request, response) => {
      await ensureBookingPayments();
      const id = positiveInt(request.params.id);
      const method = request.body?.method;
      if (!PAY_METHODS.includes(method)) throw new ApiError(400, "Choose a payment method.");
      const requestId = request.body?.requestId;
      if (
        typeof requestId !== "string" ||
        !/^[a-zA-Z0-9-]{16,64}$/.test(requestId)
      ) {
        throw new ApiError(400, "Start a new payment attempt and try again.");
      }
      const tendered = round2(Number(request.body?.received));
      if (!Number.isFinite(tendered) || tendered <= 0) {
        throw new ApiError(400, "Enter an amount received greater than zero.");
      }
      const proofFilename = request.file ? await saveReceipt(request.file) : null;
      const user = me(response);
      let alreadyProcessed = false;
      try {
        await transaction(async (connection) => {
          const [bookings] = await connection.query<Row[]>(
            "SELECT id, status, payment_status, discount_amount FROM bookings WHERE id = ? FOR UPDATE",
            [id],
          );
          if (!bookings[0]) throw new ApiError(404, "That booking no longer exists.");
          if (bookings[0].status !== "Accepted") {
            throw new ApiError(409, "Only accepted bookings can be paid.");
          }
          const [priorPayments] = await connection.query<Row[]>(
            `SELECT id, method, received FROM payments
              WHERE booking_id = ? AND idempotency_key = ? FOR UPDATE`,
            [id, requestId],
          );
          if (priorPayments[0]) {
            if (
              priorPayments[0].method !== method ||
              round2(Number(priorPayments[0].received)) !== tendered
            ) {
              throw new ApiError(
                409,
                "This payment request was already processed with different details.",
              );
            }
            alreadyProcessed = true;
            return;
          }
          const [balanceRows] = await connection.query<Row[]>(
            `SELECT COALESCE(SUM(i.unit_price), 0) AS total,
                    COALESCE((SELECT SUM(p.received - p.change_amount)
                                FROM payments p WHERE p.booking_id = ?), 0) AS collected
               FROM booking_items i WHERE i.booking_id = ?`,
            [id, id],
          );
          const total = round2(
            Number(balanceRows[0].total) - Number(bookings[0].discount_amount || 0),
          );
          const collected = round2(Number(balanceRows[0].collected));
          const balance = round2(total - collected);
          if (balance <= 0) throw new ApiError(409, "This booking is already paid.");
          if (method !== "Cash" && tendered > balance) {
            throw new ApiError(400, `Amount cannot exceed the remaining balance of ₱${balance.toFixed(2)}.`);
          }
          const applied = round2(Math.min(tendered, balance));
          const change = method === "Cash" ? round2(tendered - applied) : 0;
          const newStatus = round2(collected + applied) >= total ? "paid" : "partial_paid";
          const provisionalReceiptNo = makePaymentReceiptNo(id);
          const [payment] = await connection.query<ResultSetHeader>(
            `INSERT INTO payments
              (booking_id, method, total, received, change_amount, receipt_no,
               proof_path, idempotency_key, processed_by, paid_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
            [
              id,
              method,
              total,
              tendered,
              change,
              provisionalReceiptNo,
              proofFilename,
              requestId,
              user.id,
            ],
          );
          if (method === "Cash") {
            const officialReceiptNo = makeCashOfficialReceiptNo(
              payment.insertId,
              salonDate(),
            );
            await connection.query(
              "UPDATE payments SET receipt_no = ? WHERE id = ?",
              [officialReceiptNo, payment.insertId],
            );
          }
          await connection.query(
            `UPDATE bookings SET payment_status = ?, payment_verified_at = UTC_TIMESTAMP(),
                    payment_verified_by_id = ?, pay_seen = 0, pay_toasted = 0,
                    payment_notification_hidden = 0,
                    handled_by_id = COALESCE(handled_by_id, ?),
                    handled_by_name = COALESCE(handled_by_name, ?)
              WHERE id = ?`,
            [newStatus, user.id, user.id, shortName(user.full_name), id],
          );
        });
      } catch (error) {
        await removeReceipt(proofFilename);
        throw error;
      }
      if (alreadyProcessed) await removeReceipt(proofFilename);
      const [booking] = await loadBookings("WHERE b.id = ?", [id]);
      response.json({ booking, alreadyProcessed });
    }),
  );

  // Owner "Demo Data": 18 tagged, already-paid sample bookings for the Reports charts
  router.post(
    "/demo-data",
    requireRole("Owner"),
    wrap(async (_request, response) => {
      await ensureBookingPayments();
      const present = await query("SELECT 1 FROM bookings WHERE is_sample = 1 LIMIT 1");
      if (present.length) throw new ApiError(409, "Sample data is already loaded.");
      const services = await query("SELECT id, title, price FROM services WHERE active = 1 ORDER BY id");
      if (!services.length) throw new ApiError(400, "Add an active service first.");
      const staff = (
        await query("SELECT full_name FROM users WHERE role = 'Staff' AND active = 1 ORDER BY id")
      ).map((row) => shortName(row.full_name));
      await transaction(async (connection) => {
        for (let i = 0; i < 18; i += 1) {
          const when = new Date();
          when.setDate(when.getDate() - (i % 7));
          const day = salonDate(when);
          const main = services[(i * 2) % services.length];
          const extra =
            i % 3 === 0 ? [services[(i + 1) % services.length]].filter((s) => s.id !== main.id) : [];
          const items = [main, ...extra];
          const total = round2(items.reduce((sum, item) => sum + Number(item.price), 0));
          const [created] = await connection.query<ResultSetHeader>(
            `INSERT INTO bookings
              (customer_name, station, status, booking_type, payment_status,
               payment_method, payment_verified_at, booking_date, requested_at,
               handled_by_name, seen, toasted, pay_seen, pay_toasted, is_sample)
             VALUES ('Sample Customer', ?, 'Accepted', 'walk_in', 'paid', ?,
                     DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY), ?,
                     DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY), ?, 1, 1, 1, 1, 1)`,
            [
              `Station 0${1 + (i % 3)}`,
              PAY_METHODS[i % 3],
              i % 7,
              day,
              i % 7,
              staff.length ? staff[i % staff.length] : "Staff",
            ],
          );
          await connection.query(
            "INSERT INTO booking_items (booking_id, service_id, title, unit_price, is_addon) VALUES ?",
            [items.map((item, index) => [created.insertId, item.id, item.title, item.price, index ? 1 : 0])],
          );
          await connection.query(
            `INSERT INTO payments (booking_id, method, total, received, change_amount, receipt_no, paid_at)
             VALUES (?, ?, ?, ?, 0, ?, DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY))`,
            [created.insertId, PAY_METHODS[i % 3], total, total, `R-S${created.insertId}`, i % 7],
          );
        }
      });
      response.status(201).json({ ok: true });
    }),
  );

  router.delete(
    "/demo-data",
    requireRole("Owner"),
    wrap(async (_request, response) => {
      await execute("DELETE FROM bookings WHERE is_sample = 1");
      response.json({ ok: true });
    }),
  );

  // ---- reviews --------------------------------------------------------------
  router.get(
    "/reviews",
    wrap(async (_request, response) => {
      const rows = await query("SELECT * FROM reviews ORDER BY id DESC LIMIT 100");
      response.json({
        reviews: rows.map((row) => ({
          name: row.name,
          station: row.station,
          rating: row.rating,
          comment: row.comment,
        })),
      });
    }),
  );

  router.post(
    "/reviews",
    requireRole("Guest"),
    wrap(async (request, response) => {
      const key = request.ip || "unknown";
      if (reviewLimiter.blocked(key)) {
        throw new ApiError(429, "Too many reviews from this connection. Try again later.");
      }
      const body = request.body || {};
      const rating = Number(body.rating);
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
        throw new ApiError(400, "Please select a star rating.");
      }
      const user = me(response);
      const review = {
        name: String(user.full_name),
        station: text(body.station, "Station", 40, false),
        rating,
        comment: text(body.comment, "Comment", 1000, false),
      };
      await execute(
        "INSERT INTO reviews (customer_id, name, station, rating, comment) VALUES (?, ?, ?, ?, ?)",
        [user.id, review.name, review.station, rating, review.comment],
      );
      reviewLimiter.record(key);
      response.status(201).json({ review });
    }),
  );

  // ---- staff schedules ------------------------------------------------------
  const timeText = (value: unknown, label: string): string => {
    if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
      throw new ApiError(400, `${label} must be a time like 09:00.`);
    }
    return value + ":00";
  };

  router.get(
    "/schedules",
    staffOnly,
    wrap(async (_request, response) => {
      await ensureStaffScheduleRequestsSchema();
      const currentUser = me(response);
      const staffFilter = currentUser.role === "Staff" ? "AND u.id = ?" : "";
      const params = currentUser.role === "Staff" ? [currentUser.id] : [];
      const rows = await query(
        `SELECT u.id AS staff_id, u.username,
                s.user_id AS configured_user_id, s.work_days, s.start_time, s.end_time,
                r.id AS request_id, r.work_days AS request_work_days,
                r.start_time AS request_start_time, r.end_time AS request_end_time,
                r.status AS request_status, r.responded_at AS request_responded_at
           FROM users u
           LEFT JOIN staff_schedules s ON s.user_id = u.id
           LEFT JOIN staff_schedule_requests r
             ON r.id = (SELECT MAX(sr.id) FROM staff_schedule_requests sr WHERE sr.user_id = u.id)
          WHERE u.role = 'Staff' AND u.active = 1 ${staffFilter}
          ORDER BY u.full_name`,
        params,
      );
      response.json({
        schedules: rows.map((row) => ({
          id: Number(row.staff_id),
          user: row.username,
          days: row.work_days ? String(row.work_days).split(",") : [],
          start: row.start_time ? String(row.start_time).slice(0, 5) : "09:00",
          end: row.end_time ? String(row.end_time).slice(0, 5) : "18:00",
          station: SERVICE_STATION_NAME,
          configured: Boolean(row.configured_user_id),
          request: row.request_id
            ? {
                id: Number(row.request_id),
                days: String(row.request_work_days || "").split(",").filter(Boolean),
                start: String(row.request_start_time).slice(0, 5),
                end: String(row.request_end_time).slice(0, 5),
                status: String(row.request_status),
                respondedAt: row.request_responded_at
                  ? activityTimestamp(String(row.request_responded_at))
                  : "",
              }
            : null,
        })),
      });
    }),
  );

  router.put(
    "/schedules/:username",
    requireRole("Owner"),
    wrap(async (request, response) => {
      const body = request.body || {};
      const days: unknown[] = Array.isArray(body.days) ? body.days : [];
      if (!days.every((day) => typeof day === "string" && DAYS.includes(day))) {
        throw new ApiError(400, "Invalid working days.");
      }
      const ordered = DAYS.filter((day) => days.includes(day)).join(",");
      if (!ordered) throw new ApiError(400, "Choose at least one working day.");
      const start = timeText(body.start, "Start time");
      const end = timeText(body.end, "End time");
      if (end <= start) {
        throw new ApiError(400, "The shift end time must be after its start time.");
      }
      await ensureStaffScheduleRequestsSchema();
      await ensureActivityTable();
      const requestState = await transaction(async (connection) => {
        const [staffRows] = await connection.query<Row[]>(
          "SELECT id, username FROM users WHERE username = ? AND role = 'Staff' AND active = 1 FOR UPDATE",
          [request.params.username],
        );
        if (!staffRows[0]) {
          throw new ApiError(404, "That active staff account does not exist.");
        }
        const [existingSchedules] = await connection.query<Row[]>(
          `SELECT work_days, start_time, end_time, station
             FROM staff_schedules WHERE user_id = ? FOR UPDATE`,
          [staffRows[0].id],
        );
        const existing = existingSchedules[0];
        if (
          existing &&
          String(existing.work_days || "") === ordered &&
          String(existing.start_time).slice(0, 8) === start &&
          String(existing.end_time).slice(0, 8) === end
        ) {
          return { unchanged: true as const };
        }
        const [latestRequests] = await connection.query<Row[]>(
          `SELECT id, work_days, start_time, end_time, status
             FROM staff_schedule_requests WHERE user_id = ?
            ORDER BY id DESC LIMIT 1 FOR UPDATE`,
          [staffRows[0].id],
        );
        const latest = latestRequests[0];
        if (
          latest &&
          ["Pending", "Available"].includes(String(latest.status)) &&
          String(latest.work_days || "") === ordered &&
          String(latest.start_time).slice(0, 8) === start &&
          String(latest.end_time).slice(0, 8) === end
        ) {
          return {
            unchanged: false as const,
            id: Number(latest.id),
            status: String(latest.status),
            created: false,
          };
        }
        await connection.execute(
          `UPDATE staff_schedule_requests SET status = 'Superseded'
            WHERE user_id = ? AND status IN ('Pending','Available')`,
          [staffRows[0].id],
        );
        const [created] = await connection.execute<ResultSetHeader>(
          `INSERT INTO staff_schedule_requests
            (user_id, work_days, start_time, end_time, status)
           VALUES (?, ?, ?, ?, 'Pending')`,
          [staffRows[0].id, ordered, start, end],
        );
        const requestInfo = {
          unchanged: false as const,
          id: Number(created.insertId),
          status: "Pending",
          created: true,
        };
        await writeActivity(
          activityActor(me(response)),
          "schedule_request",
          `Requested availability from @${staffRows[0].username} for ${ordered} ${start.slice(0, 5)}–${end.slice(0, 5)}.`,
          connection,
        );
        return requestInfo;
      });
      if (requestState.unchanged) {
        response.json({ ok: true, unchanged: true });
        return;
      }
      response.status(requestState.created ? 202 : 200).json({
        ok: true,
        request: { id: requestState.id, status: requestState.status },
      });
    }),
  );

  router.put(
    "/schedules/requests/:id/respond",
    requireRole("Staff"),
    wrap(async (request, response) => {
      await ensureStaffScheduleRequestsSchema();
      const status = request.body?.status;
      if (status !== "Available" && status !== "Unavailable") {
        throw new ApiError(400, "Choose Available or Unavailable.");
      }
      const requestId = positiveInt(request.params.id, "schedule request");
      const staff = me(response);
      await transaction(async (connection) => {
        const [rows] = await connection.query<Row[]>(
          `SELECT id, status FROM staff_schedule_requests
            WHERE id = ? AND user_id = ? FOR UPDATE`,
          [requestId, staff.id],
        );
        const scheduleRequest = rows[0];
        if (!scheduleRequest) {
          throw new ApiError(404, "That availability request no longer exists.");
        }
        if (scheduleRequest.status !== "Pending") {
          throw new ApiError(409, "That availability request has already been answered.");
        }
        await connection.execute(
          `UPDATE staff_schedule_requests
              SET status = ?, responded_at = UTC_TIMESTAMP()
            WHERE id = ?`,
          [status, requestId],
        );
        await writeActivity(
          activityActor(staff),
          "schedule_response",
          `Responded ${status.toLowerCase()} to weekly schedule request ${requestId}.`,
          connection,
        );
      });
      response.json({ ok: true, status });
    }),
  );

  router.post(
    "/schedules/:username/finalize",
    requireRole("Owner"),
    wrap(async (request, response) => {
      await ensureStaffScheduleRequestsSchema();
      await ensureActivityTable();
      const owner = me(response);
      let finalized = false;
      await transaction(async (connection) => {
        const [staffRows] = await connection.query<Row[]>(
          "SELECT id, username FROM users WHERE username = ? AND role = 'Staff' AND active = 1 FOR UPDATE",
          [request.params.username],
        );
        if (!staffRows[0]) {
          throw new ApiError(404, "That active staff account does not exist.");
        }
        const [requests] = await connection.query<Row[]>(
          `SELECT id, work_days, start_time, end_time, status
             FROM staff_schedule_requests WHERE user_id = ?
            ORDER BY id DESC LIMIT 1 FOR UPDATE`,
          [staffRows[0].id],
        );
        const scheduleRequest = requests[0];
        if (!scheduleRequest || scheduleRequest.status !== "Available") {
          throw new ApiError(
            409,
            "The staff member must confirm availability before the schedule can be finalized.",
          );
        }
        const [existing] = await connection.query<Row[]>(
          "SELECT user_id FROM staff_schedules WHERE user_id = ? FOR UPDATE",
          [staffRows[0].id],
        );
        await connection.execute(
          `INSERT INTO staff_schedules (user_id, work_days, start_time, end_time, station)
           VALUES (?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE work_days = VALUES(work_days),
                                   start_time = VALUES(start_time),
                                   end_time = VALUES(end_time),
                                   station = VALUES(station)`,
          [
            staffRows[0].id,
            scheduleRequest.work_days,
            scheduleRequest.start_time,
            scheduleRequest.end_time,
            SERVICE_STATION_NAME,
          ],
        );
        await connection.execute(
          `UPDATE staff_schedule_requests SET status = 'Finalized',
                  finalized_at = UTC_TIMESTAMP()
            WHERE id = ?`,
          [scheduleRequest.id],
        );
        await writeActivity(
          activityActor(owner),
          existing.length ? "schedule_updated" : "schedule_created",
          `Finalized the confirmed weekly schedule for @${staffRows[0].username}.`,
          connection,
        );
        finalized = true;
      });
      response.json({ ok: finalized });
    }),
  );

  router.get(
    "/settings/station",
    wrap(async (_request, response) => {
      response.json({ active: await serviceStationIsActive() });
    }),
  );

  router.put(
    "/settings/station",
    requireRole("Owner"),
    wrap(async (request, response) => {
      if (typeof request.body?.active !== "boolean") {
        throw new ApiError(400, "Choose whether the service station is active.");
      }
      await execute(
        `INSERT INTO settings (setting_key, setting_value)
         VALUES ('service_station_active', ?)
         ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
        [request.body.active ? "1" : "0"],
      );
      response.json({ active: request.body.active });
    }),
  );

  // ---- offer banner ---------------------------------------------------------
  router.get(
    "/settings/promo",
    wrap(async (_request, response) => {
      const rows = await query(
        "SELECT setting_key, setting_value FROM settings WHERE setting_key IN ('promo_title','promo_desc')",
      );
      const value = (key: string): string =>
        String(rows.find((row) => row.setting_key === key)?.setting_value || "");
      response.json({ title: value("promo_title"), desc: value("promo_desc") });
    }),
  );

  router.put(
    "/settings/promo",
    requireRole("Owner"),
    wrap(async (request, response) => {
      const title = text(request.body?.title, "Title", 200);
      const desc = text(request.body?.desc, "Description", 500);
      await execute(
        `INSERT INTO settings (setting_key, setting_value) VALUES ('promo_title', ?), ('promo_desc', ?)
         ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
        [title, desc],
      );
      response.json({ title, desc });
    }),
  );

  router.get(
    "/settings/payment",
    wrap(async (_request, response) => {
      response.json(await loadPaymentSettings());
    }),
  );

  router.put(
    "/settings/payment",
    requireRole("Owner"),
    wrap(async (request, response) => {
      const submittedNumber = text(
        request.body?.gcashMobileNumber,
        "GCash mobile number",
        30,
      );
      const gcashMobileNumber = submittedNumber.replace(/[\s()-]/g, "");
      if (!/^(?:09\d{9}|\+639\d{9})$/.test(gcashMobileNumber)) {
        throw new ApiError(
          400,
          "Enter a valid Philippine mobile number, such as 09364755589.",
        );
      }
      const gcashAccountName = text(
        request.body?.gcashAccountName,
        "GCash account name",
        120,
      );
      const instructions = text(
        request.body?.instructions,
        "Payment instructions",
        1000,
      );
      await loadPaymentSettings();
      await transaction(async (connection) => {
        for (const [key, value] of [
          ["gcash_mobile_number", gcashMobileNumber],
          ["gcash_account_name", gcashAccountName],
          ["payment_instructions", instructions],
        ]) {
          await connection.execute(
            `INSERT INTO settings (setting_key, setting_value) VALUES (?, ?)
             ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
            [key, value],
          );
        }
      });
      response.json({
        gcashMobileNumber,
        gcashAccountName,
        instructions,
      });
    }),
  );

  return router;
}
