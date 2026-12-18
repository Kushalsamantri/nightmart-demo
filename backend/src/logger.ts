
import { config } from "./config.js";

type LogLevel = "debug" | "info" | "warn" | "error";

const priorities: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40
};

function write(
  level: LogLevel,
  event: string,
  metadata: Record<string, unknown> = {}
): void {
  if (priorities[level] < priorities[config.LOG_LEVEL]) {
    return;
  }

  const record = {
    timestamp: new Date().toISOString(),
    level,
    event,
    ...metadata
  };

  const output = JSON.stringify(record);

  if (level === "error" || level === "warn") {
    console.error(output);
  } else {
    console.log(output);
  }
}

export const logger = {
  debug: (event: string, metadata?: Record<string, unknown>) =>
    write("debug", event, metadata),

  info: (event: string, metadata?: Record<string, unknown>) =>
    write("info", event, metadata),

  warn: (event: string, metadata?: Record<string, unknown>) =>
    write("warn", event, metadata),

  error: (event: string, metadata?: Record<string, unknown>) =>
    write("error", event, metadata)
};
