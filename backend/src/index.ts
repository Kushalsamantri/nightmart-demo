import { config } from "./config.js";
import { logger } from "./logger.js";
import { db, initializeDatabase, closeDatabase } from "./db/database.js";
import { createApp } from "./app.js";
import { products, seedProducts } from "./db/seedData.js";

initializeDatabase();

// Seed products only when the database is empty.
const productCount = db
  .prepare("SELECT COUNT(*) AS total FROM products")
  .get() as { total: number };

if (productCount.total === 0) {
  seedProducts(db);

  logger.info("database.initial_seed.completed", {
    products: products.length
  });
}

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