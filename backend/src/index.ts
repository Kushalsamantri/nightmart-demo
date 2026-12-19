
import { config } from "./config.js";
import { logger } from "./logger.js";
import { initializeDatabase, closeDatabase } from "./db/database.js";
import { createApp } from "./app.js";

initializeDatabase();

// Seed products only when the database is empty.
const { db } = await import("./db/database.js");

const productCount = db
  .prepare("SELECT COUNT(*) AS total FROM products")
  .get() as { total: number };

if (productCount.total === 0) {
  const products = [
    {
      name: "Wireless Headphones",
      description: "Premium wireless headphones with noise cancellation.",
      category: "Electronics",
      price: 2999,
      stock: 40,
      image_url: "https://placehold.co/600x400?text=Headphones"
    },
    {
      name: "Smart Watch",
      description: "Modern smartwatch with health and fitness tracking.",
      category: "Electronics",
      price: 4499,
      stock: 30,
      image_url: "https://placehold.co/600x400?text=Smartwatch"
    },
    {
      name: "Laptop Backpack",
      description: "Water-resistant backpack with laptop compartment.",
      category: "Accessories",
      price: 1499,
      stock: 50,
      image_url: "https://placehold.co/600x400?text=Backpack"
    },
    {
      name: "Mechanical Keyboard",
      description: "RGB mechanical keyboard for productivity and gaming.",
      category: "Electronics",
      price: 3499,
      stock: 25,
      image_url: "https://placehold.co/600x400?text=Keyboard"
    },
    {
      name: "Running Shoes",
      description: "Lightweight running shoes with cushioned soles.",
      category: "Fashion",
      price: 2499,
      stock: 35,
      image_url: "https://placehold.co/600x400?text=Shoes"
    },
    {
      name: "Travel Water Bottle",
      description: "Reusable stainless steel insulated water bottle.",
      category: "Lifestyle",
      price: 699,
      stock: 100,
      image_url: "https://placehold.co/600x400?text=Bottle"
    }
  ];

  const insert = db.prepare(`
    INSERT INTO products (
      name, description, category, price, stock, image_url
    )
    VALUES (
      @name, @description, @category, @price, @stock, @image_url
    )
    ON CONFLICT(name) DO NOTHING
  `);

  const seed = db.transaction(() => {
    for (const product of products) {
      insert.run(product);
    }
  });

  seed();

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
