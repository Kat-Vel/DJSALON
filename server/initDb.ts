import "./env.js";
import mysql, {
  type ResultSetHeader,
  type RowDataPacket,
} from "mysql2/promise";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { connectionSettings, dbName } from "./db.js";
import { hashPassword } from "./security.js";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

const starterServices = [
  ["Hair Cutting", "Tailored haircut, wash, scalp conditioning massage, and custom styling.", 350,
    "https://images.unsplash.com/photo-1562322140-8baeececf3df?auto=format&fit=crop&w=600&q=80"],
  ["Hair Coloring", "Full color, balayage or highlights with a glossy finish.", 1500,
    "https://images.unsplash.com/photo-1522337360788-8b13dee7a37e?auto=format&fit=crop&w=600&q=80"],
  ["Manicure", "Nail shaping, cuticle care, pink scrub massage, and gel polish.", 450,
    "https://images.unsplash.com/photo-1604654894610-df63bc536371?auto=format&fit=crop&w=600&q=80"],
] as const;

const starterReviews = [
  ["Chloe M.", "Station 01", 5,
    "DJ Salon is stunning! My stylist recommended a rose-tea add-on and brought it right away."],
  ["Daniel K.", "Station 02", 5, "Loved the convenient service and the relaxing atmosphere."],
] as const;

const starterUsers = [
  ["owner", "Owner", "Owner", process.env.SEED_OWNER_PASSWORD || "12345"],
  ["staff", "Staff", "Staff", process.env.SEED_STAFF_PASSWORD || "12345"],
  ["customer", "Customer", "Guest", process.env.SEED_CUSTOMER_PASSWORD || "12345"],
] as const;

async function main(): Promise<void> {
  const connection = await mysql.createConnection({
    ...connectionSettings,
    multipleStatements: true,
  });
  try {
    await connection.query(
      `CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
    );
    await connection.query(`USE \`${dbName}\``);
    await connection.query("SET time_zone = '+00:00'");

    // The database is created above using DB_NAME, so drop the file's own CREATE DATABASE / USE.
    const schema = (await readFile(resolve(projectRoot, "database", "schema.sql"), "utf8"))
      .replace(/^\s*CREATE DATABASE[^;]*;/im, "")
      .replace(/^\s*USE\s+[^;]*;/im, "");
    await connection.query(schema);
    console.log(`Tables ready in database "${dbName}".`);

    const [serviceCount] = await connection.query<RowDataPacket[]>(
      "SELECT COUNT(*) AS n FROM services",
    );
    if (!serviceCount[0].n) {
      await connection.query(
        "INSERT INTO services (title, description, price, image_url) VALUES ?",
        [starterServices.map((row) => [...row])],
      );
      console.log("Added the starter services.");
    }

    const [reviewCount] = await connection.query<RowDataPacket[]>(
      "SELECT COUNT(*) AS n FROM reviews",
    );
    if (!reviewCount[0].n) {
      await connection.query(
        "INSERT INTO reviews (name, station, rating, comment) VALUES ?",
        [starterReviews.map((row) => [...row])],
      );
      console.log("Added the starter reviews.");
    }

    for (const [username, fullName, role, password] of starterUsers) {
      const [existing] = await connection.query<RowDataPacket[]>(
        "SELECT id FROM users WHERE username = ?",
        [username],
      );
      if (existing.length) continue;
      const [created] = await connection.query<ResultSetHeader>(
        `INSERT INTO users (username, full_name, role, password_hash, identity_verified, active)
         VALUES (?, ?, ?, ?, 1, 1)`,
        [username, fullName, role, await hashPassword(password)],
      );
      console.log(`Created the "${username}" account (${role}).`);
    }
    console.log("Database is ready. Change the starter passwords before going live.");
  } finally {
    await connection.end();
  }
}

main().catch((error: unknown) => {
  console.error("Database setup failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
