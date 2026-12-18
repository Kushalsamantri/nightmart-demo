
import { db, initializeDatabase, closeDatabase } from "./database.js";
import { logger } from "../logger.js";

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

    const insert = db.prepare(`
      INSERT INTO products (
        name, description, category, price, stock, image_url
      )
      VALUES (
        @name, @description, @category, @price, @stock, @image_url
      )
      ON CONFLICT(name) DO NOTHING
    `);

    for (const product of products) {
      insert.run(product);
    }
  });

  seed();

  const count = db.prepare(
    "SELECT COUNT(*) AS total FROM products"
  ).get() as { total: number };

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
