
import dotenv from "dotenv";
import { z } from "zod";
import path from "node:path";
import { fileURLToPath } from "node:url";

const currentFile = fileURLToPath(import.meta.url);
const currentDirectory = path.dirname(currentFile);

// backend/src -> project root
const projectRoot = path.resolve(currentDirectory, "../..");

dotenv.config({
  path: path.join(projectRoot, ".env")
});

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),

  NODE_ENV: z.enum([
    "development",
    "production",
    "test"
  ]).default("development"),

  LOG_LEVEL: z.enum([
    "debug",
    "info",
    "warn",
    "error"
  ]).default("info"),

  SQLITE_DB_PATH: z.string()
    .default("backend/data/nightmart.db"),

  CORS_ORIGIN: z.string()
    .default("http://localhost:5173"),

  SESSION_SECRET: z.string().min(32),

    ENABLE_CHECKOUT_FAILURE_SIMULATION: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),

    CHECKOUT_SIMULATION_TOKEN: z.string().optional()
  
});

const result = envSchema.safeParse(process.env);
if (
  result.success &&
  result.data.ENABLE_CHECKOUT_FAILURE_SIMULATION &&
  result.data.NODE_ENV !== "test"
) {
  throw new Error(
    "Checkout failure simulation is only allowed in test mode."
  );
}

if (
  result.success &&
  result.data.ENABLE_CHECKOUT_FAILURE_SIMULATION &&
  !result.data.CHECKOUT_SIMULATION_TOKEN
) {
  throw new Error(
    "CHECKOUT_SIMULATION_TOKEN is required when simulation is enabled."
  );
}

if (!result.success) {
  console.error("Invalid environment configuration:");

  for (const issue of result.error.issues) {
    console.error(`${issue.path.join(".")}: ${issue.message}`);
  }

  throw new Error("Environment validation failed.");
}

export const config = Object.freeze({
  ...result.data,
  DATABASE_PATH: path.resolve(
    projectRoot,
    result.data.SQLITE_DB_PATH
  ),
  PROJECT_ROOT: projectRoot
});

export type AppConfig = typeof config;

