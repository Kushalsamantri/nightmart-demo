import { db, initializeDatabase, closeDatabase } from "./database.js";
import { logger } from "../logger.js";
import { seedProducts } from "./seedData.js";
import { hashPassword } from "../utils/security.js";

const DEMO_USER = {
  name: "Demo Customer",
  email: "demo@example.com",
  password: process.env.DEMO_USER_PASSWORD || "NightMartDemo123!"
};

function seedDatabase(): void {
  initializeDatabase();

  const reset = process.argv.includes("--reset");

  const seed = db.transaction(() => {
    if (reset) {
      db.exec(`
        DELETE FROM order_items;
        DELETE FROM orders;
        DELETE FROM cart_items;
        DELETE FROM carts;
        DELETE FROM sessions;
        DELETE FROM users;
        DELETE FROM products;

        DELETE FROM sqlite_sequence
        WHERE name IN ('products', 'users', 'carts', 'orders');
      `);
    }

    seedProducts(db);

    const existingDemo = db
      .prepare("SELECT id FROM users WHERE email = ?")
      .get(DEMO_USER.email) as { id: number } | undefined;

    if (!existingDemo) {
      const info = db
        .prepare(
          `
          INSERT INTO users (name, email, password_hash, role)
          VALUES (?, ?, ?, 'customer')
          `
        )
        .run(DEMO_USER.name, DEMO_USER.email, hashPassword(DEMO_USER.password));

      const userId = Number(info.lastInsertRowid);
      db.prepare("INSERT INTO carts (user_id) VALUES (?)").run(userId);
    }
  });

  seed();

  const count = db
    .prepare("SELECT COUNT(*) AS total FROM products")
    .get() as { total: number };

  logger.info("database.seed.completed", {
    reset,
    products: count.total
  });

  console.log(`Database seed completed. Products: ${count.total}`);
}

try {
  seedDatabase();
} catch (error) {
  logger.error("database.seed.failed", {
    message: error instanceof Error ? error.message : "Unknown error"
  });

  process.exitCode = 1;
} finally {
  closeDatabase();
}