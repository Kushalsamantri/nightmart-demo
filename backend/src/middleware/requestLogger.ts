import type { NextFunction, Request, Response } from "express";
import crypto from "node:crypto";
import { logger } from "../logger.js";

const REQUEST_ID_HEADER = "x-request-id";
const MAX_REQUEST_ID_LENGTH = 128;
const MAX_META_HEADER_LENGTH = 64;
const SAFE_TOKEN_RE = /^[A-Za-z0-9._-]+$/;

function sanitizeHeader(value: string | undefined, maxLen: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen || !SAFE_TOKEN_RE.test(trimmed)) return undefined;
  return trimmed;
}

export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const requestId =
    sanitizeHeader(req.header(REQUEST_ID_HEADER), MAX_REQUEST_ID_LENGTH) ?? crypto.randomUUID();
  const startTimeMs = Date.now();

  req.requestId = requestId;
  req.startTimeMs = startTimeMs;
  res.setHeader("X-Request-Id", requestId);

  res.on("finish", () => {
    const durationMs = Date.now() - startTimeMs;
    const statusCode = res.statusCode;

    const payload: Record<string, unknown> = {
      requestId,
      method: req.method,
      endpoint: req.originalUrl,
      statusCode,
      durationMs,
      userAgent: req.header("user-agent") ?? "unknown"
    };

    const testId = sanitizeHeader(req.header("x-nightmart-test-id"), MAX_META_HEADER_LENGTH);
    const cohort = sanitizeHeader(req.header("x-nightmart-cohort"), MAX_META_HEADER_LENGTH);
    if (testId) payload.testId = testId;
    if (cohort) payload.cohort = cohort;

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