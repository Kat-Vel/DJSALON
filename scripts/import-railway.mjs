import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(__dirname, "..");
const defaultDumpPath = resolve(projectRoot, "database", "railway-import.sql");

const TABLES = [
  "coupon_redemptions",
  "staff_schedule_requests",
  "staff_device_alerts",
  "staff_schedules",
  "service_requests",
  "payments",
  "booking_items",
  "reviews",
  "bookings",
  "coupons",
  "devices",
  "services",
  "settings",
  "activity_logs",
  "users",
];

function cleanCredentialInput(raw) {
  let value = (raw || "").trim().replace(/^["']|["']$/g, "");
  const envPrefix = /^(?:MYSQL_PUBLIC_URL|MYSQL_URL|MYSQL_ROOT_PASSWORD|MYSQLPASSWORD|DB_PASSWORD)\s*=\s*(.+)$/i.exec(value);
  if (envPrefix) {
    value = envPrefix[1].trim().replace(/^["']|["']$/g, "");
  }
  if (/^\$\{\{[\s\S]*\}\}$/.test(value)) {
    throw new Error(
      "You pasted a Railway variable reference (${{ ... }}) instead of the actual password. Click the eye/reveal icon on MYSQL_ROOT_PASSWORD in Railway (or copy the Public Network connection URL from the Database -> Connect button).",
    );
  }
  return value;
}

function parseConnection(rawArg) {
  const cleanedArg = rawArg ? cleanCredentialInput(rawArg) : "";
  const urlString =
    (cleanedArg.startsWith("mysql://") ? cleanedArg : null) ||
    process.env.RAILWAY_MYSQL_URL ||
    process.env.MYSQL_PUBLIC_URL ||
    process.env.MYSQL_URL ||
    null;

  if (urlString) {
    const parsed = new URL(urlString);
    return {
      host: parsed.hostname,
      port: Number(parsed.port || 3306),
      user: decodeURIComponent(parsed.username || "root"),
      password: decodeURIComponent(parsed.password || ""),
      database: parsed.pathname.replace(/^\//, "") || "dj_salon",
    };
  }

  return {
    host: process.env.RAILWAY_DB_HOST || "caboose.proxy.rlwy.net",
    port: Number(process.env.RAILWAY_DB_PORT || 48215),
    user: process.env.RAILWAY_DB_USER || "root",
    password: cleanedArg || process.env.RAILWAY_DB_PASSWORD || process.env.MYSQL_ROOT_PASSWORD || "",
    database: process.env.RAILWAY_DB_NAME || "dj_salon",
  };
}

async function promptPassword(target) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(
      `Enter Railway MySQL password or full mysql:// URL for ${target.user}@${target.host}:${target.port}/${target.database}: `,
    );
    return answer.trim();
  } finally {
    rl.close();
  }
}

async function main() {
  const dumpPath = process.argv[3] ? resolve(process.argv[3]) : defaultDumpPath;
  let config = parseConnection(process.argv[2]);

  if (!config.password) {
    const entered = await promptPassword(config);
    if (!entered) {
      throw new Error("A Railway MySQL password or mysql:// URL is required.");
    }
    config = parseConnection(entered);
  }

  const sql = await readFile(dumpPath, "utf8");
  console.log(`Connecting as ${config.user}@${config.host}:${config.port}/${config.database} (password length: ${config.password.length})...`);
  const connection = await mysql.createConnection({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    multipleStatements: true,
    connectTimeout: 15000,
    timezone: "Z",
  });

  try {
    console.log(`Connected to ${config.host}:${config.port}. Preparing database "${config.database}"...`);
    await connection.query(
      `CREATE DATABASE IF NOT EXISTS \`${config.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
    );
    await connection.query(`USE \`${config.database}\``);
    await connection.query("SET FOREIGN_KEY_CHECKS = 0");

    for (const table of TABLES) {
      await connection.query(`DROP TABLE IF EXISTS \`${table}\``);
    }

    await connection.query(sql);
    await connection.query("SET FOREIGN_KEY_CHECKS = 1");

    console.log("Import succeeded. Row counts in Railway MySQL:");
    for (const table of [...TABLES].reverse()) {
      const [rows] = await connection.query(`SELECT COUNT(*) AS count FROM \`${table}\``);
      console.log(`  ${table}: ${rows[0].count}`);
    }
  } finally {
    await connection.end();
  }
}

main().catch((error) => {
  console.error("Railway import failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
