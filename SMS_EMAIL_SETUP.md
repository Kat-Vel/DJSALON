# SMS and email verification setup

The registration page sends one-time codes through a small Node.js API. SMS
uses Semaphore and email uses Gmail SMTP through Nodemailer. Provider
credentials stay on the server and must never be added to browser JavaScript or
committed to source control.

## Run locally

1. Install Node.js 20 or later.
2. From this folder, install dependencies:

   ```powershell
   npm install
   ```

3. Configure the existing `.env` file in this project folder. Do not copy
   example credentials into it. Generate separate values for `OTP_SECRET`,
   `SESSION_SECRET`, and `FACE_DATA_KEY`:

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

4. Put one generated value in each of those three variables. The server loads
   this `.env` by project path, even if the terminal is opened elsewhere.
5. Add `SEMAPHORE_API_KEY` from your Semaphore account. Configure an active
   sender name in that account if required.
6. Configure Gmail SMTP in `.env`:

   ```dotenv
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=587
   SMTP_USER=your-real-gmail@gmail.com
   SMTP_PASS=your-real-google-app-password
   SMTP_FROM="DJ Salon <your-real-gmail@gmail.com>"
   ```

   Enable 2-Step Verification on the Google account, then create an App
   Password for this application. Use a new App Password for `SMTP_PASS`, not
   your normal Gmail password. If Google displays it in groups, remove spaces
   before adding it. `SMTP_FROM` should be the authenticated Gmail address or
   an alias configured for that account. Port `587` uses STARTTLS; port `465`
   uses implicit TLS.
7. From this project folder, build and run the checks, then start the app:

   ```powershell
   npm test
   npm start
   ```

8. Open `http://localhost:3000/register.html`. Do not open the page with
   `file://` or a separate Live Server port; the frontend calls `/api/...` on
   the same origin as the backend.

Check `http://localhost:3000/api/health` for database/provider configuration
and SMTP connection status. On server startup, the terminal prints `VERIFIED`,
`FAILED`, or `NOT CONFIGURED`. Neither view exposes credentials.

## Verification behavior

- The user chooses SMS or email, requests a code, and enters the code before
  account creation is enabled.
- Every registration requires a full name and a valid `@gmail.com` address.
  Other email providers and misspelled Gmail domains are rejected. Date of
  birth is required and validated for all ID types except school IDs, where it
  is optional. Address is optional. Choosing SMS changes only which contact
  receives the verification code; it does not make the email address optional.
- Codes expire after five minutes, allow five attempts, and are limited to
  three sends per contact per 15 minutes and 20 sends per IP per hour. Email
  resends have an additional 60-second cooldown.
- A verified contact ticket expires after ten minutes and can be consumed only
  once. Changing the selected contact or channel clears verification in the UI.
  OTP values are stored only as keyed hashes, never as plaintext.
- Verification challenges and rate limits currently live in server memory.
  Restarting the server invalidates outstanding codes; a multi-instance
  production deployment should move this state to a shared store such as
  Redis and use HTTPS.

Salon accounts, bookings, services, reviews and schedules are now stored in
MySQL. The registration endpoint consumes the verified-contact ticket itself,
so an account cannot be created without a verified phone number or email. See
`DATABASE_SETUP.md` for the database setup.
