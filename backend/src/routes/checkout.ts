
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { timingSafeEqual } from "node:crypto";
import { config } from "../config.js";
import { db } from "../db/database.js";
import { logger } from "../logger.js";
import { requireAuth } from "../middleware/auth.js";
import { AppError } from "../middleware/errorHandler.js";
import type {
  OrderItemRow,
  OrderRow,
  OrderWithItems
} from "../types/index.js";

export const checkoutRouter = Router();

checkoutRouter.use(requireAuth);

const orderIdSchema = z.object({
  id: z.coerce.number().int().positive()
});

function loadOrderWithItems(
  orderId: number,
  userId: number
): OrderWithItems | null {
  const order = db
    .prepare(
      `
      SELECT id, user_id, total, status, created_at, updated_at
      FROM orders
      WHERE id = ? AND user_id = ?
      `
    )
    .get(orderId, userId) as OrderRow | undefined;

  if (!order) {
    return null;
  }

  const items = db
    .prepare(
      `
      SELECT id, order_id, product_id, product_name, quantity, unit_price
      FROM order_items
      WHERE order_id = ?
      ORDER BY id ASC
      `
    )
    .all(order.id) as OrderItemRow[];

  return { ...order, items };
}

checkoutRouter.post("/", (req: Request, res: Response) => {
  const userId = req.auth!.user.id;

  // TEST-ONLY CHECKOUT FAILURE SIMULATION
  const simulateFailure =
    req.header("x-nightmart-simulate-checkout-failure") === "true";

  if (simulateFailure) {
    if (
      config.NODE_ENV !== "test" ||
      !config.ENABLE_CHECKOUT_FAILURE_SIMULATION ||
      !config.CHECKOUT_SIMULATION_TOKEN
    ) {
      throw new AppError(
        403,
        "SIMULATION_NOT_ALLOWED",
        "Checkout failure simulation is disabled."
      );
    }

    const suppliedToken =
      req.header("x-nightmart-simulation-token") ?? "";

    const expectedToken = config.CHECKOUT_SIMULATION_TOKEN;

    const suppliedBuffer = Buffer.from(suppliedToken);
    const expectedBuffer = Buffer.from(expectedToken);

    const authorized =
      suppliedBuffer.length === expectedBuffer.length &&
      timingSafeEqual(suppliedBuffer, expectedBuffer);

    if (!authorized) {
      throw new AppError(
        403,
        "SIMULATION_UNAUTHORIZED",
        "Invalid checkout simulation token."
      );
    }

    logger.warn("checkout.failure_simulated", {
      requestId: req.requestId,
      userId
    });

    throw new AppError(
      503,
      "CHECKOUT_SIMULATED_FAILURE",
      "Simulated checkout failure for automated testing."
    );
  }

  // NORMAL CHECKOUT TRANSACTION
  const checkoutTx = db.transaction((): OrderWithItems => {
    const cart = db
      .prepare("SELECT id FROM carts WHERE user_id = ?")
      .get(userId) as { id: number } | undefined;

    if (!cart) {
      throw new AppError(400, "EMPTY_CART", "Shopping cart is empty.");
    }

    const cartItems = db
      .prepare(
        `
        SELECT
          ci.product_id AS product_id,
          ci.quantity AS quantity,
          p.name AS name,
          p.price AS price,
          p.stock AS stock,
          p.active AS active
        FROM cart_items ci
        JOIN products p ON p.id = ci.product_id
        WHERE ci.cart_id = ?
        ORDER BY ci.id ASC
        `
      )
      .all(cart.id) as Array<{
        product_id: number;
        quantity: number;
        name: string;
        price: number;
        stock: number;
        active: number;
      }>;

    if (cartItems.length === 0) {
      throw new AppError(400, "EMPTY_CART", "Shopping cart is empty.");
    }

    for (const item of cartItems) {
      if (item.active !== 1) {
        throw new AppError(
          409,
          "PRODUCT_UNAVAILABLE",
          `${item.name} is no longer available.`
        );
      }

      if (item.quantity > item.stock) {
        throw new AppError(
          409,
          "INSUFFICIENT_STOCK",
          `Insufficient stock for ${item.name}. Available: ${item.stock}, requested: ${item.quantity}.`
        );
      }
    }

    const total = Number(
      cartItems
        .reduce((sum, item) => sum + item.price * item.quantity, 0)
        .toFixed(2)
    );

    const orderInfo = db
      .prepare(
        `
        INSERT INTO orders (user_id, total, status)
        VALUES (?, ?, 'confirmed')
        `
      )
      .run(userId, total);

    const orderId = Number(orderInfo.lastInsertRowid);

    const insertItem = db.prepare(
      `
      INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price)
      VALUES (?, ?, ?, ?, ?)
      `
    );

    const decrementStock = db.prepare(
      `
      UPDATE products
      SET stock = stock - ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND stock >= ?
      `
    );

    for (const item of cartItems) {
      const stockUpdate = decrementStock.run(
        item.quantity,
        item.product_id,
        item.quantity
      );

      if (stockUpdate.changes === 0) {
        throw new AppError(
          409,
          "INSUFFICIENT_STOCK",
          `Stock changed during checkout for ${item.name}.`
        );
      }

      insertItem.run(
        orderId,
        item.product_id,
        item.name,
        item.quantity,
        item.price
      );
    }

    db.prepare("DELETE FROM cart_items WHERE cart_id = ?").run(cart.id);

    db.prepare(
      "UPDATE carts SET updated_at = CURRENT_TIMESTAMP WHERE id = ?"
    ).run(cart.id);

    const created = loadOrderWithItems(orderId, userId);

    if (!created) {
      throw new Error("Failed to load created order.");
    }

    return created;
  });

  const order = checkoutTx();

  logger.info("checkout.order.confirmed", {
    requestId: req.requestId,
    userId,
    orderId: order.id,
    total: order.total,
    itemCount: order.items.length
  });

  res.status(201).json({
    order,
    requestId: req.requestId
  });
});

checkoutRouter.get("/orders", (req: Request, res: Response) => {
  const userId = req.auth!.user.id;

  const orders = db
    .prepare(
      `
      SELECT 
        o.id, o.user_id, o.total, o.status, o.created_at, o.updated_at,
        oi.id AS oi_id, oi.order_id AS oi_order_id, oi.product_id, oi.product_name, oi.quantity, oi.unit_price
      FROM orders o
      LEFT JOIN order_items oi ON o.id = oi.order_id
      WHERE o.user_id = ?
      ORDER BY o.id DESC, oi.id ASC
      `
    )
    .all(userId) as Array<OrderRow & { oi_id: number; oi_order_id: number; product_id: number; product_name: string; quantity: number; unit_price: number }>;

  const ordersMap = new Map<number, OrderWithItems>();

  for (const row of orders) {
    let order = ordersMap.get(row.id);
    if (!order) {
      order = {
        id: row.id,
        user_id: row.user_id,
        total: row.total,
        status: row.status,
        created_at: row.created_at,
        updated_at: row.updated_at,
        items: []
      };
      ordersMap.set(row.id, order);
    }
    if (row.oi_id) {
      order.items.push({
        id: row.oi_id,
        order_id: row.oi_order_id,
        product_id: row.product_id,
        product_name: row.product_name,
        quantity: row.quantity,
        unit_price: row.unit_price
      });
    }
  }

  res.status(200).json({
    orders: Array.from(ordersMap.values()),
    total: ordersMap.size,
    requestId: req.requestId
  });
});

checkoutRouter.get("/orders/:id", (req: Request, res: Response) => {
  const { id } = orderIdSchema.parse(req.params);

  const order = loadOrderWithItems(id, req.auth!.user.id);

  if (!order) {
    throw new AppError(
      404,
      "ORDER_NOT_FOUND",
      `Order ${id} was not found.`
    );
  }

  res.status(200).json({
    order,
    requestId: req.requestId
  });
});
