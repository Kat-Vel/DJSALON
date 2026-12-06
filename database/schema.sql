-- DJ Salon — MySQL schema (MySQL 8.0+ / MariaDB 10.5+)
-- Run with:  mysql -u root -p < database/schema.sql
-- or let `npm run db:init` create the database, tables and starter data for you.

CREATE DATABASE IF NOT EXISTS dj_salon
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;
USE dj_salon;

-- ---------------------------------------------------------------------------
-- Accounts: Owner, Staff and Guest (customer)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id                      INT UNSIGNED NOT NULL AUTO_INCREMENT,
  username                VARCHAR(64)  NOT NULL,
  full_name               VARCHAR(120) NOT NULL,
  role                    ENUM('Owner','Staff','Guest') NOT NULL DEFAULT 'Guest',
  -- scrypt$N$r$p$salt$hash  (never the plain password)
  password_hash           VARCHAR(255) NOT NULL,
  phone                   VARCHAR(20)  NULL,           -- +639XXXXXXXXX
  email                   VARCHAR(254) NULL,
  verification_channel    ENUM('sms','email') NULL,    -- which contact was OTP-verified
  date_of_birth           DATE         NULL,
  address                 VARCHAR(255) NULL,
  identity_document_type  VARCHAR(60)  NULL,
  identity_verified       TINYINT(1)   NOT NULL DEFAULT 1,
  active                  TINYINT(1)   NOT NULL DEFAULT 1,
  -- AES-256-GCM encrypted 128-number face descriptor ("iv:tag:ciphertext", base64url).
  -- The browser Base64-encodes the 512-byte Float32 data; the backend decodes
  -- it into a 128-value descriptor and encrypts it before database storage.
  face_descriptor_enc     TEXT         NULL,
  created_at              DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at              DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_username (username),   -- case-insensitive via utf8mb4_unicode_ci
  UNIQUE KEY uq_users_phone (phone),
  UNIQUE KEY uq_users_email (email),
  KEY idx_users_role (role)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------------
-- User activity audit trail (timestamps are stored in UTC)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS activity_logs (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id            INT UNSIGNED NOT NULL,
  user_name          VARCHAR(120) NOT NULL,
  user_role          VARCHAR(20)  NOT NULL,
  activity           VARCHAR(120) NOT NULL,
  record_reference   VARCHAR(255) NULL, -- JSON snapshot of username and activity detail
  created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_activity_created (created_at, id),
  KEY idx_activity_user_name (user_name),
  KEY idx_activity_role (user_role),
  KEY idx_activity_type (activity)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------------
-- Persistent alerts sent by the ESP32 station buttons
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS staff_device_alerts (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  station               VARCHAR(40) NOT NULL,
  alert_type            ENUM('call_staff','billing','addons') NOT NULL,
  status                ENUM('active','acknowledged') NOT NULL DEFAULT 'active',
  created_at            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  acknowledged_at       DATETIME NULL,
  acknowledged_by_id    INT UNSIGNED NULL,
  acknowledged_by_name  VARCHAR(120) NULL,
  PRIMARY KEY (id),
  KEY idx_staff_device_alert_status_created (status, created_at, id),
  CONSTRAINT fk_staff_device_alert_acknowledger
    FOREIGN KEY (acknowledged_by_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------------
-- Services offered by the salon
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS services (
  id           INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  title        VARCHAR(120)  NOT NULL,
  description  VARCHAR(500)  NOT NULL,
  price        DECIMAL(10,2) NOT NULL,
  image_url    VARCHAR(500)  NOT NULL DEFAULT '',
  active       TINYINT(1)    NOT NULL DEFAULT 1,
  created_at   DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_services_title (title),
  CONSTRAINT chk_services_price CHECK (price >= 0)
) ENGINE=InnoDB;

-- Owner-managed coupons. A coupon is an offer that can be redeemed once per account.
CREATE TABLE IF NOT EXISTS coupons (
  id               INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code             VARCHAR(40) NOT NULL,
  title            VARCHAR(120) NOT NULL,
  description      VARCHAR(500) NOT NULL DEFAULT '',
  discount_percent DECIMAL(5,2) NOT NULL,
  active           TINYINT(1) NOT NULL DEFAULT 1,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_coupons_code (code),
  CONSTRAINT chk_coupons_discount_percent CHECK (discount_percent > 0 AND discount_percent < 100)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------------
-- Booking requests (online receipts are verified before acceptance)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS bookings (
  id               INT UNSIGNED NOT NULL AUTO_INCREMENT,
  customer_id      INT UNSIGNED NULL,
  customer_name    VARCHAR(120) NOT NULL,            -- snapshot, kept if the account is deleted
  station          VARCHAR(40)  NOT NULL DEFAULT 'Station 01',
  status           ENUM('Pending','Accepted','Rejected','Cancelled','Completed') NOT NULL DEFAULT 'Pending',
  booking_type     ENUM('online','walk_in') NOT NULL DEFAULT 'online',
  downpayment_amount DECIMAL(10,2) NOT NULL DEFAULT 0,
  payment_proof_path VARCHAR(255) NULL,
  reference_no     VARCHAR(100) NULL,
  payment_method   VARCHAR(20) NULL,
  payment_status   ENUM('unpaid','for_verification','partial_paid','paid') NOT NULL DEFAULT 'unpaid',
  payment_verified_at DATETIME NULL,
  payment_verified_by_id INT UNSIGNED NULL,
  coupon_offer_id  INT UNSIGNED NULL,
  coupon_code      VARCHAR(40) NULL,
  coupon_title     VARCHAR(120) NULL,
  discount_percent DECIMAL(5,2) NOT NULL DEFAULT 0,
  discount_amount  DECIMAL(10,2) NOT NULL DEFAULT 0,
  booking_date     DATE         NOT NULL,            -- salon-local date
  appointment_date DATE         NULL,                 -- salon-local appointment date
  appointment_time TIME         NULL,                 -- salon-local appointment start
  requested_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,  -- UTC
  handled_by_id    INT UNSIGNED NULL,
  handled_by_name  VARCHAR(120) NULL,
  decided_at       DATETIME     NULL,
  cancellation_reason VARCHAR(1000) NULL,
  refund_proof_path VARCHAR(255) NULL,
  -- customer notification flags
  seen             TINYINT(1)   NOT NULL DEFAULT 0,
  toasted          TINYINT(1)   NOT NULL DEFAULT 0,
  pay_seen         TINYINT(1)   NOT NULL DEFAULT 0,
  pay_toasted      TINYINT(1)   NOT NULL DEFAULT 0,
  status_notification_hidden  TINYINT(1) NOT NULL DEFAULT 0,
  payment_notification_hidden TINYINT(1) NOT NULL DEFAULT 0,
  is_sample        TINYINT(1)   NOT NULL DEFAULT 0,  -- owner "Demo Data" rows
  PRIMARY KEY (id),
  KEY idx_bookings_customer (customer_id),
  KEY idx_bookings_status (status),
  KEY idx_bookings_date (booking_date),
  KEY idx_bookings_appointment_slot (appointment_date, appointment_time, status),
  KEY idx_bookings_payment_status (payment_status),
  CONSTRAINT fk_bookings_customer FOREIGN KEY (customer_id)   REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT fk_bookings_handler  FOREIGN KEY (handled_by_id) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT fk_bookings_payment_verifier FOREIGN KEY (payment_verified_by_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS coupon_redemptions (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  customer_id      INT UNSIGNED NOT NULL,
  coupon_id        INT UNSIGNED NOT NULL,
  booking_id       INT UNSIGNED NOT NULL,
  coupon_code      VARCHAR(40) NOT NULL,
  coupon_title     VARCHAR(120) NOT NULL,
  discount_percent DECIMAL(5,2) NOT NULL,
  original_total   DECIMAL(10,2) NOT NULL,
  discount_amount  DECIMAL(10,2) NOT NULL,
  redeemed_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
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
    CHECK (original_total > 0 AND discount_amount > 0 AND discount_amount < original_total)
) ENGINE=InnoDB;

-- Main service + add-ons of a booking, with the price at the time of booking
CREATE TABLE IF NOT EXISTS booking_items (
  id          INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  booking_id  INT UNSIGNED  NOT NULL,
  service_id  INT UNSIGNED  NULL,
  title       VARCHAR(120)  NOT NULL,
  unit_price  DECIMAL(10,2) NOT NULL,
  is_addon    TINYINT(1)    NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY idx_items_booking (booking_id),
  CONSTRAINT fk_items_booking FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE CASCADE,
  CONSTRAINT fk_items_service FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------------
-- Verified payment transactions (multiple installments per booking)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payments (
  id             INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  booking_id     INT UNSIGNED  NOT NULL,
  method         ENUM('Cash','GCash','Maya','Bank','Card') NOT NULL,
  total          DECIMAL(10,2) NOT NULL,
  received       DECIMAL(10,2) NOT NULL,
  change_amount  DECIMAL(10,2) NOT NULL DEFAULT 0,
  receipt_no     VARCHAR(20)   NOT NULL,
  proof_path     VARCHAR(255)  NULL,
  idempotency_key VARCHAR(64) NULL,
  paid_at        DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,  -- UTC
  processed_by   INT UNSIGNED  NULL,
  PRIMARY KEY (id),
  KEY idx_payments_booking_paid (booking_id, paid_at, id),
  UNIQUE KEY uq_payments_receipt (receipt_no),
  UNIQUE KEY uq_payments_booking_idempotency (booking_id, idempotency_key),
  CONSTRAINT fk_payments_booking FOREIGN KEY (booking_id)   REFERENCES bookings (id) ON DELETE CASCADE,
  CONSTRAINT fk_payments_staff   FOREIGN KEY (processed_by) REFERENCES users (id)    ON DELETE SET NULL
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------------
-- Customer reviews / feedback
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS reviews (
  id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
  customer_id  INT UNSIGNED NULL,
  name         VARCHAR(80)  NOT NULL DEFAULT 'DJ Guest',
  station      VARCHAR(40)  NOT NULL DEFAULT '',
  rating       TINYINT UNSIGNED NOT NULL,
  comment      VARCHAR(1000) NOT NULL DEFAULT '',
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_reviews_created (created_at),
  CONSTRAINT chk_reviews_rating CHECK (rating BETWEEN 1 AND 5),
  CONSTRAINT fk_reviews_customer FOREIGN KEY (customer_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------------
-- Staff weekly schedules
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS staff_schedules (
  user_id     INT UNSIGNED NOT NULL,
  work_days   SET('Mon','Tue','Wed','Thu','Fri','Sat','Sun') NOT NULL DEFAULT 'Mon,Tue,Wed,Thu,Fri',
  start_time  TIME         NOT NULL DEFAULT '09:00:00',
  end_time    TIME         NOT NULL DEFAULT '18:00:00',
  station     VARCHAR(40)  NOT NULL DEFAULT 'Station 01',
  PRIMARY KEY (user_id),
  CONSTRAINT fk_schedules_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS staff_schedule_requests (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id       INT UNSIGNED NOT NULL,
  work_days     SET('Mon','Tue','Wed','Thu','Fri','Sat','Sun') NOT NULL,
  start_time    TIME NOT NULL,
  end_time      TIME NOT NULL,
  status        ENUM('Pending','Available','Unavailable','Finalized','Superseded')
                NOT NULL DEFAULT 'Pending',
  responded_at  DATETIME NULL,
  finalized_at  DATETIME NULL,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_schedule_requests_user (user_id, id),
  CONSTRAINT fk_schedule_requests_user
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------------
-- Site settings (customer offer banner)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS settings (
  setting_key    VARCHAR(60) NOT NULL,
  setting_value  TEXT        NOT NULL,
  PRIMARY KEY (setting_key)
) ENGINE=InnoDB;

INSERT IGNORE INTO settings (setting_key, setting_value) VALUES
  ('promo_title', 'Rose Gold Pamper Package - 20% Off!'),
  ('promo_desc',  'Includes a haircut, luxury scalp massage, and pink gel manicure.');
