import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { db } from "../db/database.js";
import { AppError } from "../middleware/errorHandler.js";
import type { ProductRow } from "../types/index.js";

export const productsRouter = Router();

const listQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  category: z.string().trim().max(60).optional(),
  inStock: z.enum(["true", "false"]).optional()
});

const idParamSchema = z.object({
  id: z.coerce.number().int().positive()
});

productsRouter.get("/", (req: Request, res: Response) => {
  const query = listQuerySchema.parse(req.query);

  const conditions: string[] = ["active = 1"];
  const params: unknown[] = [];

  if (query.search && query.search.length > 0) {
    conditions.push("(name LIKE ? OR description LIKE ?)");
    const pattern = `%${query.search}%`;
    params.push(pattern, pattern);
  }

  if (query.category && query.category.length > 0) {
    conditions.push("LOWER(category) = LOWER(?)");
    params.push(query.category);
  }

  if (query.inStock === "true") {
    conditions.push("stock > 0");
  }

  const sql = `
    SELECT id, name, description, category, price, stock, image_url, active, created_at, updated_at
    FROM products
    WHERE ${conditions.join(" AND ")}
    ORDER BY id ASC
  `;

  const products = db.prepare(sql).all(...params) as ProductRow[];

  const categories = db
    .prepare(
      "SELECT DISTINCT category FROM products WHERE active = 1 ORDER BY category ASC"
    )
    .all() as Array<{ category: string }>;

  res.status(200).json({
    products,
    categories: categories.map((c) => c.category),
    total: products.length,
    requestId: req.requestId
  });
});

productsRouter.get("/:id", (req: Request, res: Response) => {
  const { id } = idParamSchema.parse(req.params);

  const product = db
    .prepare(
      `
      SELECT id, name, description, category, price, stock, image_url, active, created_at, updated_at
      FROM products
      WHERE id = ? AND active = 1
      `
    )
    .get(id) as ProductRow | undefined;

  if (!product) {
    throw new AppError(404, "PRODUCT_NOT_FOUND", `Product ${id} was not found.`);
  }

  res.status(200).json({
    product,
    requestId: req.requestId
  });
});