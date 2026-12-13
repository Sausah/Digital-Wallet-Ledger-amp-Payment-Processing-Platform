import { ApiErrorEnvelope } from "@fincore/shared-types";
import { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { AppError } from "../core/errors";
import { AppLogger } from "../core/logger";

export function errorHandlerMiddleware(logger: AppLogger) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    const correlationId = req.correlationId ?? "unknown";
    const timestamp = new Date().toISOString();

    if (err instanceof AppError) {
      const payload: ApiErrorEnvelope = {
        error: {
          code: err.code,
          message: err.message,
          ...(err.details !== undefined ? { details: err.details } : {}),
          correlationId,
          timestamp,
        },
      };
      res.status(err.statusCode).json(payload);
      return;
    }

    if (err instanceof ZodError) {
      const payload: ApiErrorEnvelope = {
        error: {
          code: "VALIDATION_ERROR",
          message: "Request validation failed",
          details: err.flatten(),
          correlationId,
          timestamp,
        },
      };
      res.status(400).json(payload);
      return;
    }

    logger.error({ correlationId, err }, "unhandled_api_error");
    const payload: ApiErrorEnvelope = {
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "An unexpected internal error occurred",
        correlationId,
        timestamp,
      },
    };
    res.status(500).json(payload);
  };
}

export function notFoundMiddleware(req: Request, res: Response): void {
  const payload: ApiErrorEnvelope = {
    error: {
      code: "ROUTE_NOT_FOUND",
      message: `No route matches ${req.method} ${req.originalUrl}`,
      correlationId: req.correlationId ?? "unknown",
      timestamp: new Date().toISOString(),
    },
  };
  res.status(404).json(payload);
}
