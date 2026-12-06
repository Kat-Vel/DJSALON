# MySQL database setup

The salon now keeps its data in MySQL instead of the browser's localStorage:
accounts, bookings, payments, services, reviews, staff schedules and the offer
banner. Needs **MySQL 8.0+** (or MariaDB 10.5+) and Node.js 20+.

## 1. Create the database user

In the MySQL shell (`mysql -u root -p`):

```sql
CREATE DATABASE dj_salon CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'dj_salon_app'@'127.0.0.1' IDENTIFIED BY 'pick-a-strong-password';
GRANT ALL PRIVILEGES ON dj_salon.* TO 'dj_salon_app'@'127.0.0.1';
```

## 2. Configure `.env`

Update the existing `.env` file in this project folder with the `DB_*` values
from step 1. The server loads this file from the project path, regardless of
the terminal's current directory. Generate each of the three secrets
separately and paste them in (`OTP_SECRET`, `SESSION_SECRET`, `FACE_DATA_KEY`):

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Keep `FACE_DATA_KEY` safe: it encrypts the saved face data, and changing it
makes existing face data unreadable.

## 3. Create the tables and starter data

```powershell
npm install
npm run db:init
npm start
```

`npm run db:init` is safe to run again. It creates the 8 tables from
`database/schema.sql` and adds the starter services, reviews and these
accounts if they are missing:

| Username   | Role     | Password                                   |
| ---------- | -------- | ------------------------------------------ |
| `owner`    | Owner    | `12345` (or `SEED_OWNER_PASSWORD`)         |
| `staff`    | Staff    | `12345` (or `SEED_STAFF_PASSWORD`)         |
| `customer` | Customer | `12345` (or `SEED_CUSTOMER_PASSWORD`)      |

Change these before the site is public. Customers must have a registered face
to sign in, so the starter `customer` account cannot log in until it is
replaced by a real registration through `register.html`.

Open http://localhost:3000. `http://localhost:3000/api/health` reports whether
the database connection works.

## Tables

| Table             | Holds                                                              |
| ----------------- | ------------------------------------------------------------------ |
| `users`           | Owner / Staff / customer accounts, scrypt password hash, encrypted face data |
| `services`        | Treatments, price, image, active flag                              |
| `bookings`        | Requests with status (Pending / Accepted / Rejected) and notification flags |
| `booking_items`   | Main service + add-ons of a booking, with the price at booking time |
| `payments`        | One payment per booking: method, total, received, change, receipt  |
| `reviews`         | Customer feedback                                                  |
| `staff_schedules` | Working days, hours and station per staff member                   |
| `settings`        | The customer offer banner                                          |

## Things to know

- Passwords are hashed with scrypt on the server. Face data is encrypted with
  AES-256-GCM, and the live face is now compared on the server, not in the
  browser.
- Sessions use an HttpOnly cookie. Set `COOKIE_SECURE=true` once the site runs
  over HTTPS.
- Bookings refresh from the server every 8 seconds, so staff and customers on
  different devices see each other's changes.
- Data saved earlier in a browser's localStorage is not migrated.
- Verification codes and rate limits are still held in server memory (see
  `SMS_EMAIL_SETUP.md`); restarting the server invalidates pending codes.
- The ID and face checks during registration still run in the browser, so the
  server trusts the result. Treat that as a prototype-level check.
