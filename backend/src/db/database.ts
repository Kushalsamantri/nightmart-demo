
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { logger } from "../logger.js";

const databaseDirectory = path.dirname(config.DATABASE_PATH);

fs.mkdirSync(databaseDirectory, { recursive: true });

// Explicit type prevents TS4023 declaration errors.
export const db: import("better-sqlite3").Database =
  new Database(config.DATABASE_PATH);

db.pragma("foreign_keys = ON");
db.pragma("journal_mode = WAL");
db.pragma("busy_timeout = 5000");
db.pragma("synchronous = NORMAL");

export function initializeDatabase(): void {
  const schemaPath = path.join(
    config.PROJECT_ROOT,
    "backend",
    "src",
    "db",
    "schema.sql"
  );

  if (!fs.existsSync(schemaPath)) {
    throw new Error(`Database schema not found: ${schemaPath}`);
  }

  const schema = fs.readFileSync(schemaPath, "utf8");

  db.exec(schema);

  logger.info("database.initialized", {
    database: path.basename(config.DATABASE_PATH),
    foreignKeys: true,
    journalMode: "WAL"
  });
}

export function closeDatabase(): void {
  if (db.open) {
    db.close();
    logger.info("database.closed");
  }
}
