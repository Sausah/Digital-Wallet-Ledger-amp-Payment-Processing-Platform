import {
  AuthorizePaymentIntentSchema,
  CreateDisputeSchema,
  CreatePaymentIntentSchema,
  CreateRefundReversalSchema,
  CreateTransferSchema,
  DISPUTE_STATUSES,
  ResolveReconciliationItemSchema,
  RunReconciliationSchema,
  UpdateDisputeSchema,
} from "@fincore/shared-types";
import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { ValidationError } from "../../core/errors";
import { authenticateJwt, requireRoles } from "../../middleware/auth";
import { validateBody, validateQuery } from "../../middleware/validate";
import { RequestMeta } from "../auth/auth.service";
import { TokenService } from "../auth/token.service";
import { DisputesAndReconService } from "./disputes-recon.service";
import { TransfersAndPaymentsService } from "./transfers-payments.service";

const PaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const DisputesQuerySchema = PaginationQuerySchema.extend({
  status: z.enum(DISPUTE_STATUSES).optional(),
});

const StatementQuerySchema = z.object({
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});

function getMeta(req: Request): RequestMeta {
  return {
    correlationId: req.correlationId,
    ipAddress: req.ip ?? null,
    userAgent: req.header("user-agent") ?? null,
  };
}

function requireIdempotencyKey(req: Request): string {
  const key = req.header("idempotency-key")?.trim();
  if (!key || key.length < 8 || key.length > 128) {
    throw new ValidationError(
      "Missing or invalid Idempotency-Key header (8-128 characters required)"
    );
  }
  return key;
}

export function createTransfersRouter(
  service: TransfersAndPaymentsService,
  tokenService: TokenService
): Router {
  const router = Router();
  const requireAuth = authenticateJwt(tokenService);

  router.post(
    "/",
    requireAuth,
    validateBody(CreateTransferSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const idempotencyKey = requireIdempotencyKey(req);
        const result = await service.createTransfer(
          req.auth!.userId,
          req.auth!.role,
          req.body,
          idempotencyKey,
          getMeta(req)
        );
        res.status(result.replayed ? 200 : 201).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    "/",
    requireAuth,
    validateQuery(PaginationQuerySchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const q = PaginationQuerySchema.parse(req.query);
        const result = await service.listTransfers(
          req.auth!.userId,
          req.auth!.role,
          q.page,
          q.limit
        );
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}

export function createPaymentIntentsRouter(
  service: TransfersAndPaymentsService,
  tokenService: TokenService
): Router {
  const router = Router();
  const requireAuth = authenticateJwt(tokenService);

  router.post(
    "/",
    requireAuth,
    validateBody(CreatePaymentIntentSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const idempotencyKey = requireIdempotencyKey(req);
        const result = await service.createPaymentIntent(
          req.auth!.userId,
          req.auth!.role,
          req.body,
          idempotencyKey,
          getMeta(req)
        );
        res.status(result.replayed ? 200 : 201).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    "/",
    requireAuth,
    validateQuery(PaginationQuerySchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const q = PaginationQuerySchema.parse(req.query);
        const result = await service.listPaymentIntents(
          req.auth!.userId,
          req.auth!.role,
          q.page,
          q.limit
        );
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/:intentId/authorize",
    requireAuth,
    validateBody(AuthorizePaymentIntentSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const paymentIntent = await service.authorizePaymentIntent(
          req.auth!.userId,
          req.auth!.role,
          String(req.params.intentId),
          req.body.customerWalletId,
          getMeta(req)
        );
        res.status(200).json({ paymentIntent });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/:intentId/capture",
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const paymentIntent = await service.capturePaymentIntent(
          req.auth!.userId,
          req.auth!.role,
          String(req.params.intentId),
          getMeta(req)
        );
        res.status(200).json({ paymentIntent });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/:intentId/cancel",
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const paymentIntent = await service.cancelPaymentIntent(
          req.auth!.userId,
          req.auth!.role,
          String(req.params.intentId),
          getMeta(req)
        );
        res.status(200).json({ paymentIntent });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}

export function createRefundsRouter(
  service: TransfersAndPaymentsService,
  tokenService: TokenService
): Router {
  const router = Router();
  const requireAuth = authenticateJwt(tokenService);

  router.post(
    "/",
    requireAuth,
    validateBody(CreateRefundReversalSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const result = await service.executeRefundOrReversal(
          req.auth!.userId,
          req.auth!.role,
          req.body,
          getMeta(req)
        );
        res.status(201).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}

export function createStatementsRouter(
  service: TransfersAndPaymentsService,
  tokenService: TokenService
): Router {
  const router = Router();
  const requireAuth = authenticateJwt(tokenService);

  router.get(
    "/wallets/:walletId",
    requireAuth,
    validateQuery(StatementQuerySchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const q = StatementQuerySchema.parse(req.query);
        const now = new Date();
        const periodEnd = q.to ? new Date(q.to) : now;
        const periodStart = q.from
          ? new Date(q.from)
          : new Date(periodEnd.getTime() - 30 * 24 * 60 * 60 * 1000);

        const statement = await service.getWalletFinancialStatement(
          req.auth!.userId,
          req.auth!.role,
          String(req.params.walletId),
          periodStart,
          periodEnd
        );
        res.status(200).json({ statement });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}

export function createDisputesRouter(
  service: DisputesAndReconService,
  tokenService: TokenService
): Router {
  const router = Router();
  const requireAuth = authenticateJwt(tokenService);

  router.post(
    "/",
    requireAuth,
    validateBody(CreateDisputeSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const dispute = await service.openDispute(
          req.auth!.userId,
          req.auth!.role,
          req.body,
          getMeta(req)
        );
        res.status(201).json({ dispute });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    "/",
    requireAuth,
    validateQuery(DisputesQuerySchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const q = DisputesQuerySchema.parse(req.query);
        const result = await service.listDisputes(req.auth!.userId, req.auth!.role, q);
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.patch(
    "/:disputeId",
    requireAuth,
    requireRoles("SUPPORT_AGENT", "OPERATIONS_ANALYST", "FINANCE_ADMIN", "PLATFORM_ADMIN"),
    validateBody(UpdateDisputeSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const dispute = await service.updateDispute(
          req.auth!.userId,
          req.auth!.role,
          String(req.params.disputeId),
          req.body,
          getMeta(req)
        );
        res.status(200).json({ dispute });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}

export function createReconciliationRouter(
  service: DisputesAndReconService,
  tokenService: TokenService
): Router {
  const router = Router();
  const requireAuth = authenticateJwt(tokenService);
  const requireReconRole = requireRoles("OPERATIONS_ANALYST", "FINANCE_ADMIN", "PLATFORM_ADMIN");

  router.post(
    "/runs",
    requireAuth,
    requireReconRole,
    validateBody(RunReconciliationSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const run = await service.runReconciliation(
          req.auth!.userId,
          req.auth!.role,
          req.body,
          getMeta(req)
        );
        res.status(201).json({ run });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    "/runs",
    requireAuth,
    requireReconRole,
    validateQuery(PaginationQuerySchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const q = PaginationQuerySchema.parse(req.query);
        const result = await service.listReconciliationRuns(q.page, q.limit);
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    "/runs/:runId",
    requireAuth,
    requireReconRole,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const run = await service.getReconciliationRun(String(req.params.runId));
        res.status(200).json({ run });
      } catch (err) {
        next(err);
      }
    }
  );

  router.patch(
    "/items/:itemId",
    requireAuth,
    requireReconRole,
    validateBody(ResolveReconciliationItemSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const item = await service.resolveReconciliationItem(
          req.auth!.userId,
          req.auth!.role,
          String(req.params.itemId),
          req.body.status,
          req.body.notes,
          getMeta(req)
        );
        res.status(200).json({ item });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
