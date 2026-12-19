import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { logger } from "../logger.js";

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: unknown
  ) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function notFoundHandler(
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  res.status(404).json({
    error: {
      code: "NOT_FOUND",
      message: `Route not found: ${req.method} ${req.originalUrl}`
    },
    requestId: req.requestId
  });
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (res.headersSent) {
    return;
  }

  if (err instanceof SyntaxError && (err as any).status === 400 && 'body' in err) {
    res.status(400).json({
      error: {
        code: "INVALID_JSON",
        message: "Malformed JSON."
      },
      requestId: req.requestId
    });
    return;
  }

  if (err instanceof ZodError) {
    const details = err.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message
    }));

    logger.warn("http.request.validation_error", {
      requestId: req.requestId,
      method: req.method,
      endpoint: req.originalUrl,
      errorCode: "VALIDATION_ERROR"
    });

    res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Request validation failed.",
        details
      },
      requestId: req.requestId
    });

    return;
  }

  if (err instanceof AppError) {
    logger.warn("http.request.app_error", {
      requestId: req.requestId,
      method: req.method,
      endpoint: req.originalUrl,
      statusCode: err.statusCode,
      errorCode: err.code,
      message: err.message
    });

    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined
          ? { details: err.details }
          : {})
      },
      requestId: req.requestId
    });

    return;
  }

  const message =
    err instanceof Error
      ? err.message
      : "Unexpected internal server error";

  logger.error("http.request.unhandled_error", {
    requestId: req.requestId,
    method: req.method,
    endpoint: req.originalUrl,
    errorCode: "INTERNAL_SERVER_ERROR",
    message
  });

  res.status(500).json({
    error: {
      code: "INTERNAL_SERVER_ERROR",
      message: "An unexpected error occurred."
    },
    requestId: req.requestId
  });
}