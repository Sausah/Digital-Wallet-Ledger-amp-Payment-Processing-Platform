import { SimulateWebhookSchema } from "@fincore/shared-types";
import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { authenticateJwt, requireRoles } from "../../middleware/auth";
import { validateBody, validateQuery } from "../../middleware/validate";
import { TokenService } from "../auth/token.service";
import { WebhooksAndSandboxService } from "./webhooks.service";

const PaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const NotificationsQuerySchema = PaginationQuerySchema.extend({
  unreadOnly: z
    .union([z.boolean(), z.enum(["true", "false"])])
    .optional()
    .transform((v) => v === true || v === "true"),
});

export function createWebhooksRouter(
  service: WebhooksAndSandboxService,
  tokenService: TokenService
): Router {
  const router = Router();
  const requireAuth = authenticateJwt(tokenService);

  // Public provider webhook endpoint protected by HMAC-SHA256 signature verification
  router.post(
    "/ingest",
    validateBody(SimulateWebhookSchema),
    async (req: Request & { rawBody?: string }, res: Response, next: NextFunction) => {
      try {
        const rawBody = req.rawBody ?? JSON.stringify(req.body);
        const signature = req.header("x-fincore-signature");
        const result = await service.ingestSignedWebhook(
          rawBody,
          signature,
          req.body,
          req.correlationId
        );
        res.status(result.status === "duplicate" ? 200 : 202).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  // Staff/Admin sandbox webhook simulator
  router.post(
    "/sandbox/simulate",
    requireAuth,
    requireRoles("OPERATIONS_ANALYST", "FINANCE_ADMIN", "PLATFORM_ADMIN"),
    validateBody(SimulateWebhookSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const result = await service.simulateSandboxWebhook(req.body, req.correlationId);
        res.status(result.status === "duplicate" ? 200 : 202).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    "/events",
    requireAuth,
    requireRoles("OPERATIONS_ANALYST", "FINANCE_ADMIN", "PLATFORM_ADMIN"),
    validateQuery(PaginationQuerySchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const q = PaginationQuerySchema.parse(req.query);
        const result = await service.listWebhookEvents(q.page, q.limit);
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}

export function createNotificationsRouter(
  service: WebhooksAndSandboxService,
  tokenService: TokenService
): Router {
  const router = Router();
  const requireAuth = authenticateJwt(tokenService);

  router.get(
    "/",
    requireAuth,
    validateQuery(NotificationsQuerySchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const q = NotificationsQuerySchema.parse(req.query);
        const result = await service.listNotifications(
          req.auth!.userId,
          Boolean(q.unreadOnly),
          q.page,
          q.limit
        );
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.patch(
    "/:notificationId/read",
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const notification = await service.markNotificationRead(
          req.auth!.userId,
          String(req.params.notificationId)
        );
        res.status(200).json({ notification });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/read-all",
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const result = await service.markAllNotificationsRead(req.auth!.userId);
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
