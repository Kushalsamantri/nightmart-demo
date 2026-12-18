import type {
  NextFunction,
  Request,
  Response
} from "express";

import crypto from "node:crypto";
import { logger } from "../logger.js";

const REQUEST_ID_HEADER = "x-request-id";
const MAX_REQUEST_ID_LENGTH = 128;

export function requestLogger(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const incoming = req.header(REQUEST_ID_HEADER);

  const sanitizedIncoming =
    typeof incoming === "string" &&
    incoming.trim().length > 0
      ? incoming.trim().slice(0, MAX_REQUEST_ID_LENGTH)
      : undefined;

  const requestId = sanitizedIncoming ?? crypto.randomUUID();
  const startTimeMs = Date.now();

  req.requestId = requestId;
  req.startTimeMs = startTimeMs;

  res.setHeader("X-Request-Id", requestId);

  res.on("finish", () => {
    const durationMs = Date.now() - startTimeMs;
    const statusCode = res.statusCode;

    const payload = {
      requestId,
      method: req.method,
      endpoint: req.originalUrl,
      statusCode,
      durationMs,
      userAgent: req.header("user-agent") ?? "unknown"
    };

    if (statusCode >= 500) {
      logger.error("http.request.completed", payload);
    } else if (statusCode >= 400) {
      logger.warn("http.request.completed", payload);
    } else {
      logger.info("http.request.completed", payload);
    }
  });

  next();
}