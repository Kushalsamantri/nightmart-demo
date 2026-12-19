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

  const requestId =
    typeof incoming === "string" && /^[A-Za-z0-9._-]+$/.test(incoming)
      ? incoming
      : crypto.randomUUID();

  const startTimeMs = Date.now();

  req.requestId = requestId;
  req.startTimeMs = startTimeMs;

  res.setHeader("X-Request-Id", requestId);

  res.on("finish", () => {
    const durationMs = Date.now() - startTimeMs;
    const statusCode = res.statusCode;

    const payload: any = {
      requestId,
      method: req.method,
      endpoint: req.originalUrl,
      statusCode,
      durationMs,
      userAgent: req.header("user-agent") ?? "unknown"
    };

    const testId = req.header("x-nightmart-test-id");
    const cohort = req.header("x-nightmart-cohort");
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