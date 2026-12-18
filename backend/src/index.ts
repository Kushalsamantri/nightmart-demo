import { config } from "./config.js";
import { logger } from "./logger.js";
import { initializeDatabase, closeDatabase } from "./db/database.js";
import { createApp } from "./app.js";

initializeDatabase();

const app = createApp();

const server = app.listen(config.PORT, () => {
  logger.info("server.started", {
    port: config.PORT,
    env: config.NODE_ENV,
    url: `http://localhost:${config.PORT}`
  });
});

function shutdown(signal: string): void {
  logger.info("server.shutting_down", { signal });
  server.close(() => {
    closeDatabase();
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));