import "./env.js";
import mysql, {
  type Pool,
  type PoolConnection,
  type ResultSetHeader,
  type RowDataPacket,
} from "mysql2/promise";

export type Row = RowDataPacket;

export const dbName = process.env.DB_NAME || "dj_salon";
if (!/^[A-Za-z0-9_]+$/.test(dbName)) {
  throw new Error("DB_NAME may only contain letters, numbers and underscores.");
}

export const connectionSettings = {
  host: process.env.DB_HOST || "127.0.0.1",
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || "root",
  password: process.env.DB_PASSWORD || "",
  charset: "utf8mb4",
  timezone: "Z", // DATETIME columns are stored and read as UTC
  dateStrings: true, // DATE / DATETIME come back as plain strings
  decimalNumbers: true, // DECIMAL comes back as a number, not a string
};

export const pool: Pool = mysql.createPool({
  ...connectionSettings,
  database: dbName,
  waitForConnections: true,
  connectionLimit: Number(process.env.DB_POOL_SIZE || 10),
});

let staffDeviceAlertSchemaReady: Promise<void> | null = null;
let staffScheduleRequestSchemaReady: Promise<void> | null = null;
let couponSchemaReady: Promise<void> | null = null;

export async function query<T extends Row = Row>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const [rows] = await pool.query<T[]>(sql, params);
  return rows;
}

export async function execute(
  sql: string,
  params: unknown[] = [],
): Promise<ResultSetHeader> {
  const [result] = await pool.query<ResultSetHeader>(sql, params);
  return result;
}

export async function ensureBookingPaymentSchema(): Promise<void> {
  const columns = await query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bookings'`,
  );
  const existingColumns = new Set(columns.map((row) => String(row.COLUMN_NAME)));
  const bookingColumns: Record<string, string> = {
    booking_type: "ENUM('online','walk_in') NOT NULL DEFAULT 'online'",
    downpayment_amount: "DECIMAL(10,2) NOT NULL DEFAULT 0",
    payment_proof_path: "VARCHAR(255) NULL",
    reference_no: "VARCHAR(100) NULL",
    payment_method: "VARCHAR(20) NULL",
    payment_status:
      "ENUM('unpaid','for_verification','partial_paid','paid') NOT NULL DEFAULT 'unpaid'",
    payment_verified_at: "DATETIME NULL",
    payment_verified_by_id: "INT UNSIGNED NULL",
    cancellation_reason: "VARCHAR(1000) NULL",
    refund_proof_path: "VARCHAR(255) NULL",
    appointment_date: "DATE NULL",
    appointment_time: "TIME NULL",
    status_notification_hidden: "TINYINT(1) NOT NULL DEFAULT 0",
    payment_notification_hidden: "TINYINT(1) NOT NULL DEFAULT 0",
  };
  for (const [column, definition] of Object.entries(bookingColumns)) {
    if (!existingColumns.has(column)) {
      await execute(`ALTER TABLE bookings ADD COLUMN ${column} ${definition}`);
    }
  }

  const bookingIndexes = await query(
    `SELECT INDEX_NAME FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bookings'
        AND INDEX_NAME = 'idx_bookings_payment_status'`,
  );
  if (!bookingIndexes.length) {
    await execute(
      "ALTER TABLE bookings ADD KEY idx_bookings_payment_status (payment_status)",
    );
  }
  const appointmentIndex = await query(
    `SELECT INDEX_NAME FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bookings'
        AND INDEX_NAME = 'idx_bookings_appointment_slot'`,
  );
  if (!appointmentIndex.length) {
    await execute(
      "ALTER TABLE bookings ADD KEY idx_bookings_appointment_slot (appointment_date, appointment_time, status)",
    );
  }
  const verifierConstraint = await query(
    `SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bookings'
        AND CONSTRAINT_NAME = 'fk_bookings_payment_verifier'`,
  );
  if (!verifierConstraint.length) {
    await execute(
      `ALTER TABLE bookings ADD CONSTRAINT fk_bookings_payment_verifier
       FOREIGN KEY (payment_verified_by_id) REFERENCES users (id) ON DELETE SET NULL`,
    );
  }

  const paymentColumns = await query(
    `SELECT COLUMN_TYPE FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payments' AND COLUMN_NAME = 'method'`,
  );
  const paymentMethodType = String(paymentColumns[0]?.COLUMN_TYPE || "");
  if (!paymentMethodType.includes("'Maya'") || !paymentMethodType.includes("'Bank'")) {
    await execute(
      "ALTER TABLE payments MODIFY method ENUM('Cash','GCash','Maya','Bank','Card') NOT NULL",
    );
  }
  const paymentDetailColumns = await query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payments'
        AND COLUMN_NAME IN ('proof_path', 'idempotency_key')`,
  );
  const existingPaymentColumns = new Set(
    paymentDetailColumns.map((row) => String(row.COLUMN_NAME)),
  );
  if (!existingPaymentColumns.has("proof_path")) {
    await execute("ALTER TABLE payments ADD COLUMN proof_path VARCHAR(255) NULL");
  }
  if (!existingPaymentColumns.has("idempotency_key")) {
    await execute(
      "ALTER TABLE payments ADD COLUMN idempotency_key VARCHAR(64) NULL",
    );
  }
  const paymentBookingIndex = await query(
    `SELECT INDEX_NAME FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payments'
        AND INDEX_NAME = 'idx_payments_booking_paid'`,
  );
  if (!paymentBookingIndex.length) {
    await execute(
      "ALTER TABLE payments ADD KEY idx_payments_booking_paid (booking_id, paid_at, id)",
    );
  }
  const paymentIdempotencyIndex = await query(
    `SELECT INDEX_NAME FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payments'
        AND INDEX_NAME = 'uq_payments_booking_idempotency'`,
  );
  if (!paymentIdempotencyIndex.length) {
    await execute(
      "ALTER TABLE payments ADD UNIQUE KEY uq_payments_booking_idempotency (booking_id, idempotency_key)",
    );
  }
  const paymentIndexes = await query(
    `SELECT INDEX_NAME FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payments'
        AND INDEX_NAME = 'uq_payments_booking'`,
  );
  if (paymentIndexes.length) {
    await execute("ALTER TABLE payments DROP INDEX uq_payments_booking");
  }

  await execute(
    `UPDATE bookings b
        SET downpayment_amount = ROUND((
              SELECT COALESCE(SUM(i.unit_price), 0)
                FROM booking_items i WHERE i.booking_id = b.id
            ) * 0.20, 2)
      WHERE b.booking_type = 'online' AND downpayment_amount = 0`,
  );
  await execute(
    `UPDATE bookings b
        SET payment_status = CASE
              WHEN (SELECT COALESCE(SUM(p.received - p.change_amount), 0)
                      FROM payments p WHERE p.booking_id = b.id) >=
                   (SELECT COALESCE(SUM(i.unit_price), 0)
                      FROM booking_items i WHERE i.booking_id = b.id)
              THEN 'paid'
              ELSE 'partial_paid'
            END,
            payment_verified_at = (
              SELECT MAX(p.paid_at) FROM payments p WHERE p.booking_id = b.id
            ),
            payment_verified_by_id = (
              SELECT p.processed_by FROM payments p
               WHERE p.booking_id = b.id ORDER BY p.paid_at DESC, p.id DESC LIMIT 1
            )
      WHERE payment_status = 'unpaid'
        AND EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = b.id)`,
  );
}

export async function ensureCouponSchema(): Promise<void> {
  if (!couponSchemaReady) {
    couponSchemaReady = (async () => {
      await execute(
        `CREATE TABLE IF NOT EXISTS coupons (
          id INT UNSIGNED NOT NULL AUTO_INCREMENT,
          code VARCHAR(40) NOT NULL,
          title VARCHAR(120) NOT NULL,
          description VARCHAR(500) NOT NULL DEFAULT '',
          discount_percent DECIMAL(5,2) NOT NULL,
          active TINYINT(1) NOT NULL DEFAULT 1,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          UNIQUE KEY uq_coupons_code (code),
          CONSTRAINT chk_coupons_discount_percent
            CHECK (discount_percent > 0 AND discount_percent < 100)
        ) ENGINE=InnoDB`,
      );

      const bookingColumns = await query(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bookings'`,
      );
      const existingColumns = new Set(
        bookingColumns.map((row) => String(row.COLUMN_NAME)),
      );
      const discountColumns: Record<string, string> = {
        coupon_offer_id: "INT UNSIGNED NULL",
        coupon_code: "VARCHAR(40) NULL",
        coupon_title: "VARCHAR(120) NULL",
        discount_percent: "DECIMAL(5,2) NOT NULL DEFAULT 0",
        discount_amount: "DECIMAL(10,2) NOT NULL DEFAULT 0",
      };
      for (const [column, definition] of Object.entries(discountColumns)) {
        if (!existingColumns.has(column)) {
          await execute(
            `ALTER TABLE bookings ADD COLUMN ${column} ${definition}`,
          );
        }
      }

      await execute(
        `CREATE TABLE IF NOT EXISTS coupon_redemptions (
          id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
          customer_id INT UNSIGNED NOT NULL,
          coupon_id INT UNSIGNED NOT NULL,
          booking_id INT UNSIGNED NOT NULL,
          coupon_code VARCHAR(40) NOT NULL,
          coupon_title VARCHAR(120) NOT NULL,
          discount_percent DECIMAL(5,2) NOT NULL,
          original_total DECIMAL(10,2) NOT NULL,
          discount_amount DECIMAL(10,2) NOT NULL,
          redeemed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          UNIQUE KEY uq_coupon_redemptions_customer (customer_id),
          UNIQUE KEY uq_coupon_redemptions_booking (booking_id),
          CONSTRAINT fk_coupon_redemptions_customer
            FOREIGN KEY (customer_id) REFERENCES users (id) ON DELETE CASCADE,
          CONSTRAINT fk_coupon_redemptions_coupon
            FOREIGN KEY (coupon_id) REFERENCES coupons (id) ON DELETE RESTRICT,
          CONSTRAINT fk_coupon_redemptions_booking
            FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
          CONSTRAINT chk_coupon_redemptions_percent
            CHECK (discount_percent > 0 AND discount_percent < 100),
          CONSTRAINT chk_coupon_redemptions_amounts
            CHECK (original_total > 0 AND discount_amount > 0
              AND discount_amount < original_total)
        ) ENGINE=InnoDB`,
      );

      const existingCoupons = await query("SELECT id FROM coupons LIMIT 1");
      if (!existingCoupons.length) {
        await execute(
          `INSERT IGNORE INTO coupons
            (code, title, description, discount_percent, active)
           VALUES (?, ?, ?, ?, 1)`,
          [
            "ROSEGOLD20",
            "Rose Gold Pamper Package",
            "Enjoy 20% off your booking.",
            20,
          ],
        );
      }
    })().catch((error: unknown) => {
      couponSchemaReady = null;
      throw error;
    });
  }
  return couponSchemaReady;
}

export async function ensureStaffDeviceAlertsSchema(): Promise<void> {
  if (!staffDeviceAlertSchemaReady) {
    staffDeviceAlertSchemaReady = execute(
      `CREATE TABLE IF NOT EXISTS staff_device_alerts (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        station VARCHAR(40) NOT NULL,
        alert_type ENUM('call_staff','billing','addons') NOT NULL,
        status ENUM('active','acknowledged') NOT NULL DEFAULT 'active',
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        acknowledged_at DATETIME NULL,
        acknowledged_by_id INT UNSIGNED NULL,
        acknowledged_by_name VARCHAR(120) NULL,
        PRIMARY KEY (id),
        KEY idx_staff_device_alert_status_created (status, created_at, id),
        CONSTRAINT fk_staff_device_alert_acknowledger
          FOREIGN KEY (acknowledged_by_id) REFERENCES users (id) ON DELETE SET NULL
      ) ENGINE=InnoDB`,
    )
      .then(() => undefined)
      .catch((error: unknown) => {
        staffDeviceAlertSchemaReady = null;
        throw error;
      });
  }
  return staffDeviceAlertSchemaReady;
}

export async function ensureStaffScheduleRequestsSchema(): Promise<void> {
  if (!staffScheduleRequestSchemaReady) {
    staffScheduleRequestSchemaReady = execute(
      `CREATE TABLE IF NOT EXISTS staff_schedule_requests (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        user_id INT UNSIGNED NOT NULL,
        work_days SET('Mon','Tue','Wed','Thu','Fri','Sat','Sun') NOT NULL,
        start_time TIME NOT NULL,
        end_time TIME NOT NULL,
        status ENUM('Pending','Available','Unavailable','Finalized','Superseded')
          NOT NULL DEFAULT 'Pending',
        responded_at DATETIME NULL,
        finalized_at DATETIME NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        KEY idx_schedule_requests_user (user_id, id),
        CONSTRAINT fk_schedule_requests_user
          FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
      ) ENGINE=InnoDB`,
    )
      .then(() => undefined)
      .catch((error: unknown) => {
        staffScheduleRequestSchemaReady = null;
        throw error;
      });
  }
  return staffScheduleRequestSchemaReady;
}

export async function transaction<T>(
  work: (connection: PoolConnection) => Promise<T>,
): Promise<T> {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
