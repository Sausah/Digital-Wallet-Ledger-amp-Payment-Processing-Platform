import {
  EvaluateRiskSchema,
  FeePreviewSchema,
  RISK_ALERT_STATUSES,
  RISK_SEVERITIES,
  UpdateRiskAlertSchema,
} from "@fincore/shared-types";
import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { authenticateJwt, requireRoles } from "../../middleware/auth";
import { validateBody, validateQuery } from "../../middleware/validate";
import { RequestMeta } from "../auth/auth.service";
import { TokenService } from "../auth/token.service";
import { RiskService } from "./risk.service";

const ListAlertsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(RISK_ALERT_STATUSES).optional(),
  severity: z.enum(RISK_SEVERITIES).optional(),
});

function getMeta(req: Request): RequestMeta {
  return {
    correlationId: req.correlationId,
    ipAddress: req.ip ?? null,
    userAgent: req.header("user-agent") ?? null,
  };
}

export function createRiskRouter(
  riskService: RiskService,
  tokenService: TokenService
): Router {
  const router = Router();
  const requireAuth = authenticateJwt(tokenService);

  router.post(
    "/fees/preview",
    requireAuth,
    validateBody(FeePreviewSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const result = await riskService.previewFees(req.body, req.correlationId);
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/evaluate",
    requireAuth,
    requireRoles("OPERATIONS_ANALYST", "FINANCE_ADMIN", "PLATFORM_ADMIN"),
    validateBody(EvaluateRiskSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const result = await riskService.evaluateAndPersistAlert(
          req.auth!.userId,
          req.auth!.role,
          req.body,
          getMeta(req)
        );
        res.status(result.alert ? 201 : 200).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    "/alerts",
    requireAuth,
    requireRoles("SUPPORT_AGENT", "OPERATIONS_ANALYST", "FINANCE_ADMIN", "PLATFORM_ADMIN"),
    validateQuery(ListAlertsQuerySchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const q = ListAlertsQuerySchema.parse(req.query);
        const result = await riskService.listAlerts(q);
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.patch(
    "/alerts/:alertId",
    requireAuth,
    requireRoles("OPERATIONS_ANALYST", "FINANCE_ADMIN", "PLATFORM_ADMIN"),
    validateBody(UpdateRiskAlertSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const alert = await riskService.updateAlert(
          req.auth!.userId,
          req.auth!.role,
          String(req.params.alertId),
          req.body,
          getMeta(req)
        );
        res.status(200).json({ alert });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
