import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { db } from "../db/database.js";
import { requireAuth } from "../middleware/auth.js";
import { AppError } from "../middleware/errorHandler.js";
import type { CartItemDetail, CartResponse, ProductRow } from "../types/index.js";

export const cartRouter = Router();

cartRouter.use(requireAuth);

const addItemSchema = z.object({
  productId: z.coerce.number().int().positive(),
  quantity: z.coerce.number().int().min(1).max(99)
});

const updateItemSchema = z.object({
  quantity: z.coerce.number().int().min(1).max(99)
});

const itemParamSchema = z.object({
  productId: z.coerce.number().int().positive()
});

function getOrCreateCartId(userId: number): number {
  const existing = db
    .prepare("SELECT id FROM carts WHERE user_id = ?")
    .get(userId) as { id: number } | undefined;

  if (existing) {
    return existing.id;
  }

  const info = db.prepare("INSERT INTO carts (user_id) VALUES (?)").run(userId);
  return Number(info.lastInsertRowid);
}

export function buildCartResponse(userId: number): CartResponse {
  const cartId = getOrCreateCartId(userId);

  const rows = db
    .prepare(
      `
      SELECT
        ci.id AS id,
        p.id AS product_id,
        p.name AS name,
        p.category AS category,
        p.price AS price,
        p.stock AS stock,
        p.image_url AS image_url,
        ci.quantity AS quantity
      FROM cart_items ci
      JOIN products p ON p.id = ci.product_id
      WHERE ci.cart_id = ?
      ORDER BY ci.id ASC
      `
    )
    .all(cartId) as Array<Omit<CartItemDetail, "line_total">>;

  const items: CartItemDetail[] = rows.map((row) => ({
    ...row,
    line_total: Number((row.price * row.quantity).toFixed(2))
  }));

  const subtotal = Number(
    items.reduce((sum, item) => sum + item.line_total, 0).toFixed(2)
  );
  const totalItems = items.reduce((sum, item) => sum + item.quantity, 0);

  return {
    cart_id: cartId,
    user_id: userId,
    items,
    subtotal,
    total_items: totalItems
  };
}

cartRouter.get("/", (req: Request, res: Response) => {
  const cart = buildCartResponse(req.auth!.user.id);
  res.status(200).json({ ...cart, requestId: req.requestId });
});

cartRouter.post("/items", (req: Request, res: Response) => {
  const input = addItemSchema.parse(req.body);
  const userId = req.auth!.user.id;

  const cart = db.transaction(() => {
    const product = db
      .prepare(
        "SELECT id, name, stock, active FROM products WHERE id = ? AND active = 1"
      )
      .get(input.productId) as Pick<ProductRow, "id" | "name" | "stock" | "active"> | undefined;

    if (!product) {
      throw new AppError(404, "PRODUCT_NOT_FOUND", `Product ${input.productId} not found.`);
    }

    const cartId = getOrCreateCartId(userId);

    const existing = db
      .prepare(
        "SELECT id, quantity FROM cart_items WHERE cart_id = ? AND product_id = ?"
      )
      .get(cartId, product.id) as { id: number; quantity: number } | undefined;

    const newQuantity = (existing?.quantity ?? 0) + input.quantity;
    if (newQuantity > product.stock) {
      throw new AppError(
        409,
        "INSUFFICIENT_STOCK",
        `Only ${product.stock} unit(s) available for ${product.name}.`
      );
    }

    if (existing) {
      db.prepare(
        "UPDATE cart_items SET quantity = ? WHERE id = ?"
      ).run(newQuantity, existing.id);
    } else {
      db.prepare(
        "INSERT INTO cart_items (cart_id, product_id, quantity) VALUES (?, ?, ?)"
      ).run(cartId, product.id, newQuantity);
    }

    db.prepare(
      "UPDATE carts SET updated_at = CURRENT_TIMESTAMP WHERE id = ?"
    ).run(cartId);

    return buildCartResponse(userId);
  })();
  res.status(200).json({ ...cart, requestId: req.requestId });
});

cartRouter.patch("/items/:productId", (req: Request, res: Response) => {
  const { productId } = itemParamSchema.parse(req.params);
  const { quantity } = updateItemSchema.parse(req.body);
  const userId = req.auth!.user.id;
  const cartId = getOrCreateCartId(userId);

  const product = db
    .prepare("SELECT id, name, stock FROM products WHERE id = ? AND active = 1")
    .get(productId) as Pick<ProductRow, "id" | "name" | "stock"> | undefined;

  if (!product) {
    throw new AppError(404, "PRODUCT_NOT_FOUND", `Product ${productId} not found.`);
  }

  if (quantity > product.stock) {
    throw new AppError(
      409,
      "INSUFFICIENT_STOCK",
      `Only ${product.stock} unit(s) available for ${product.name}.`
    );
  }

  const info = db
    .prepare(
      "UPDATE cart_items SET quantity = ? WHERE cart_id = ? AND product_id = ?"
    )
    .run(quantity, cartId, productId);

  if (info.changes === 0) {
    throw new AppError(404, "CART_ITEM_NOT_FOUND", "Item not found in cart.");
  }

  db.prepare(
    "UPDATE carts SET updated_at = CURRENT_TIMESTAMP WHERE id = ?"
  ).run(cartId);

  const cart = buildCartResponse(userId);
  res.status(200).json({ ...cart, requestId: req.requestId });
});

cartRouter.delete("/items/:productId", (req: Request, res: Response) => {
  const { productId } = itemParamSchema.parse(req.params);
  const userId = req.auth!.user.id;
  const cartId = getOrCreateCartId(userId);

  db.prepare(
    "DELETE FROM cart_items WHERE cart_id = ? AND product_id = ?"
  ).run(cartId, productId);

  db.prepare(
    "UPDATE carts SET updated_at = CURRENT_TIMESTAMP WHERE id = ?"
  ).run(cartId);

  const cart = buildCartResponse(userId);
  res.status(200).json({ ...cart, requestId: req.requestId });
});

cartRouter.delete("/", (req: Request, res: Response) => {
  const userId = req.auth!.user.id;
  const cartId = getOrCreateCartId(userId);

  db.prepare("DELETE FROM cart_items WHERE cart_id = ?").run(cartId);
  db.prepare(
    "UPDATE carts SET updated_at = CURRENT_TIMESTAMP WHERE id = ?"
  ).run(cartId);

  const cart = buildCartResponse(userId);
  res.status(200).json({ ...cart, requestId: req.requestId });
});