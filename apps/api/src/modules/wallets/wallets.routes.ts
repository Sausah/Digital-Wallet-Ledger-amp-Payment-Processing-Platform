import {
  CURRENCIES,
  CreateWalletSchema,
  SimulatedDepositSchema,
  SimulatedWithdrawalSchema,
  UpdateWalletStatusSchema,
  WALLET_STATUSES,
} from "@fincore/shared-types";
import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { ValidationError } from "../../core/errors";
import { authenticateJwt, requireRoles } from "../../middleware/auth";
import { validateBody, validateQuery } from "../../middleware/validate";
import { RequestMeta } from "../auth/auth.service";
import { TokenService } from "../auth/token.service";
import { WalletsService } from "./wallets.service";

const ListWalletsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  currency: z.enum(CURRENCIES).optional(),
  status: z.enum(WALLET_STATUSES).optional(),
  ownerUserId: z.string().uuid().optional(),
});

const EntriesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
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

export function createWalletsRouter(
  walletsService: WalletsService,
  tokenService: TokenService
): Router {
  const router = Router();
  const requireAuth = authenticateJwt(tokenService);

  router.post(
    "/",
    requireAuth,
    validateBody(CreateWalletSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const wallet = await walletsService.createWallet(
          req.auth!.userId,
          req.auth!.role,
          req.body.currency,
          getMeta(req)
        );
        res.status(201).json({ wallet });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    "/",
    requireAuth,
    validateQuery(ListWalletsQuerySchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const query = ListWalletsQuerySchema.parse(req.query);
        const result = await walletsService.listWallets(
          req.auth!.userId,
          req.auth!.role,
          query
        );
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.get("/:walletId", requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const wallet = await walletsService.getWalletById(
        req.auth!.userId,
        req.auth!.role,
        String(req.params.walletId)
      );
      res.status(200).json({ wallet });
    } catch (err) {
      next(err);
    }
  });

  router.patch(
    "/:walletId/status",
    requireAuth,
    requireRoles("OPERATIONS_ANALYST", "FINANCE_ADMIN", "PLATFORM_ADMIN"),
    validateBody(UpdateWalletStatusSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const wallet = await walletsService.updateWalletStatus(
          req.auth!.userId,
          req.auth!.role,
          String(req.params.walletId),
          req.body.status,
          req.body.reason,
          getMeta(req)
        );
        res.status(200).json({ wallet });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/:walletId/deposit",
    requireAuth,
    validateBody(SimulatedDepositSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const idempotencyKey = requireIdempotencyKey(req);
        const result = await walletsService.depositSimulated(
          req.auth!.userId,
          req.auth!.role,
          String(req.params.walletId),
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

  router.post(
    "/:walletId/withdraw",
    requireAuth,
    validateBody(SimulatedWithdrawalSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const idempotencyKey = requireIdempotencyKey(req);
        const result = await walletsService.withdrawSimulated(
          req.auth!.userId,
          req.auth!.role,
          String(req.params.walletId),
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
    "/:walletId/entries",
    requireAuth,
    validateQuery(EntriesQuerySchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const query = EntriesQuerySchema.parse(req.query);
        const result = await walletsService.listWalletEntries(
          req.auth!.userId,
          req.auth!.role,
          String(req.params.walletId),
          query.page,
          query.limit
        );
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
