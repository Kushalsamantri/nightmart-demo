import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { db } from "../db/database.js";
import { logger } from "../logger.js";
import { requireAuth } from "../middleware/auth.js";
import { AppError } from "../middleware/errorHandler.js";
import {
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  verifyPassword
} from "../utils/security.js";
import type { PublicUser, UserRow } from "../types/index.js";

export const authRouter = Router();

const SESSION_DURATION_MS = 24 * 60 * 60 * 1000;

const registerSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(255).toLowerCase(),
  password: z.string().min(8).max(128)
});

const loginSchema = z.object({
  email: z.string().trim().email().max(255).toLowerCase(),
  password: z.string().min(1).max(128)
});

function createSession(userId: number): { token: string; expiresAt: string } {
  const token = generateSessionToken();
  const sessionIdHash = hashSessionToken(token);
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS).toISOString();

  db.prepare("INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)").run(
    sessionIdHash,
    userId,
    expiresAt
  );

  return { token, expiresAt };
}

authRouter.post("/register", (req: Request, res: Response) => {
  const input = registerSchema.parse(req.body);

  const registerTx = db.transaction(() => {
    const passwordHash = hashPassword(input.password);
    let userId: number;
    try {
      const info = db
        .prepare(
          `
          INSERT INTO users (name, email, password_hash, role)
          VALUES (?, ?, ?, 'customer')
          `
        )
        .run(input.name, input.email, passwordHash);
      userId = Number(info.lastInsertRowid);
    } catch (err) {
      if (
        err &&
        typeof err === "object" &&
        "code" in err &&
        (err as { code?: string }).code === "SQLITE_CONSTRAINT_UNIQUE"
      ) {
        throw new AppError(409, "EMAIL_EXISTS", "An account with this email already exists.");
      }
      throw err;
    }

    db.prepare("INSERT INTO carts (user_id) VALUES (?)").run(userId);

    const user = db
      .prepare(
        `
        SELECT id, name, email, role, created_at, updated_at
        FROM users
        WHERE id = ?
        `
      )
      .get(userId) as PublicUser;

    const session = createSession(userId);
    return { user, session };
  });

  const { user, session } = registerTx();

  logger.info("auth.user.registered", {
    requestId: req.requestId,
    userId: user.id
  });

  res.status(201).json({
    user,
    token: session.token,
    expiresAt: session.expiresAt,
    requestId: req.requestId
  });
});

authRouter.post("/login", (req: Request, res: Response) => {
  const input = loginSchema.parse(req.body);

  const userRow = db
    .prepare(
      `
      SELECT id, name, email, password_hash, role, created_at, updated_at
      FROM users
      WHERE email = ?
      `
    )
    .get(input.email) as UserRow | undefined;

  if (!userRow || !verifyPassword(input.password, userRow.password_hash)) {
    throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
  }

  const session = createSession(userRow.id);

  const user: PublicUser = {
    id: userRow.id,
    name: userRow.name,
    email: userRow.email,
    role: userRow.role,
    created_at: userRow.created_at,
    updated_at: userRow.updated_at
  };

  logger.info("auth.user.logged_in", {
    requestId: req.requestId,
    userId: user.id
  });

  res.status(200).json({
    user,
    token: session.token,
    expiresAt: session.expiresAt,
    requestId: req.requestId
  });
});

authRouter.post("/logout", requireAuth, (req: Request, res: Response) => {
  db.prepare("DELETE FROM sessions WHERE id = ?").run(req.auth!.sessionIdHash);

  logger.info("auth.user.logged_out", {
    requestId: req.requestId,
    userId: req.auth!.user.id
  });

  res.status(200).json({
    message: "Logged out successfully.",
    requestId: req.requestId
  });
});

authRouter.get("/me", requireAuth, (req: Request, res: Response) => {
  res.status(200).json({
    user: req.auth!.user,
    requestId: req.requestId
  });
});