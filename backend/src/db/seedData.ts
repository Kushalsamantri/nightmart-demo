export interface SeedProduct {
  name: string;
  description: string;
  category: string;
  price: number;
  stock: number;
  image_url: string;
}

export const products: SeedProduct[] = [
  {
    name: "Wireless Headphones",
    description: "Premium wireless headphones with noise cancellation.",
    category: "Electronics",
    price: 2999,
    stock: 40,
    image_url: "/products/headphones.svg"
  },
  {
    name: "Smart Watch",
    description: "Modern smartwatch with health and fitness tracking.",
    category: "Electronics",
    price: 4499,
    stock: 30,
    image_url: "/products/smartwatch.svg"
  },
  {
    name: "Laptop Backpack",
    description: "Water-resistant backpack with laptop compartment.",
    category: "Accessories",
    price: 1499,
    stock: 50,
    image_url: "/products/backpack.svg"
  },
  {
    name: "Mechanical Keyboard",
    description: "RGB mechanical keyboard for productivity and gaming.",
    category: "Electronics",
    price: 3499,
    stock: 25,
    image_url: "/products/keyboard.svg"
  },
  {
    name: "Running Shoes",
    description: "Lightweight running shoes with cushioned soles.",
    category: "Fashion",
    price: 2499,
    stock: 35,
    image_url: "/products/shoes.svg"
  },
  {
    name: "Travel Water Bottle",
    description: "Reusable stainless steel insulated water bottle.",
    category: "Lifestyle",
    price: 699,
    stock: 100,
    image_url: "/products/bottle.svg"
  }
];

interface SeedableDatabase {
  prepare(sql: string): { run(params: SeedProduct): unknown };
  transaction(fn: () => void): () => void;
}

export function seedProducts(database: SeedableDatabase): void {
  const insert = database.prepare(`
    INSERT INTO products (
      name, description, category, price, stock, image_url
    )
    VALUES (
      @name, @description, @category, @price, @stock, @image_url
    )
    ON CONFLICT(name) DO NOTHING
  `);

  const runSeed = database.transaction(() => {
    for (const product of products) {
      insert.run(product);
    }
  });

  runSeed();
}