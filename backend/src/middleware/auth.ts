import type { NextFunction, Request, Response } from "express";
import { db } from "../db/database.js";
import { hashSessionToken } from "../utils/security.js";
import { AppError } from "./errorHandler.js";
import type { PublicUser } from "../types/index.js";

function extractToken(req: Request): string | null {
  const authHeader = req.header("authorization");

  if (
    typeof authHeader === "string" &&
    authHeader.startsWith("Bearer ")
  ) {
    const token = authHeader.slice(7).trim();

    if (token.length > 0) {
      return token;
    }
  }

  const altHeader = req.header("x-session-token");

  if (
    typeof altHeader === "string" &&
    altHeader.trim().length > 0
  ) {
    return altHeader.trim();
  }

  return null;
}

export function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  const rawToken = extractToken(req);

  if (!rawToken) {
    next(
      new AppError(
        401,
        "UNAUTHORIZED",
        "Authentication token required."
      )
    );
    return;
  }

  const sessionIdHash = hashSessionToken(rawToken);

  const row = db
    .prepare(
      `
      SELECT
        s.id AS session_id,
        s.expires_at AS expires_at,
        u.id AS id,
        u.name AS name,
        u.email AS email,
        u.role AS role,
        u.created_at AS created_at,
        u.updated_at AS updated_at
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.id = ?
      `
    )
    .get(sessionIdHash) as
    | (PublicUser & {
        session_id: string;
        expires_at: string;
      })
    | undefined;

  if (!row) {
    next(
      new AppError(
        401,
        "UNAUTHORIZED",
        "Invalid or expired session."
      )
    );
    return;
  }

  const expiryMs = Date.parse(row.expires_at);

  if (Number.isNaN(expiryMs) || expiryMs <= Date.now()) {
    db.prepare("DELETE FROM sessions WHERE id = ?")
      .run(sessionIdHash);

    next(
      new AppError(
        401,
        "SESSION_EXPIRED",
        "Session has expired."
      )
    );
    return;
  }

  req.auth = {
    sessionIdHash,
    user: {
      id: row.id,
      name: row.name,
      email: row.email,
      role: row.role,
      created_at: row.created_at,
      updated_at: row.updated_at
    }
  };

  next();
}