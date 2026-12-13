import { LEDGER_TX_TYPES, UserRole } from "@fincore/shared-types";
import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { ForbiddenError, NotFoundError } from "../../core/errors";
import { authenticateJwt, requireRoles } from "../../middleware/auth";
import { validateQuery } from "../../middleware/validate";
import { TokenService } from "../auth/token.service";
import { LedgerRepository, toLedgerTransactionDTO } from "./ledger.repository";

const STAFF_READ_ROLES: UserRole[] = [
  "SUPPORT_AGENT",
  "OPERATIONS_ANALYST",
  "FINANCE_ADMIN",
  "PLATFORM_ADMIN",
];

const ListTransactionsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  walletId: z.string().uuid().optional(),
  txType: z.enum(LEDGER_TX_TYPES).optional(),
});

export function createLedgerRouter(
  ledgerRepo: LedgerRepository,
  tokenService: TokenService
): Router {
  const router = Router();
  const requireAuth = authenticateJwt(tokenService);

  router.get(
    "/transactions",
    requireAuth,
    validateQuery(ListTransactionsQuerySchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const query = ListTransactionsQuerySchema.parse(req.query);
        const isStaff = STAFF_READ_ROLES.includes(req.auth!.role);
        const { items, total } = await ledgerRepo.listLedgerTransactions({
          ownerUserId: isStaff ? undefined : req.auth!.userId,
          walletId: query.walletId,
          txType: query.txType,
          page: query.page,
          limit: query.limit,
        });

        res.status(200).json({
          data: items.map(toLedgerTransactionDTO),
          pagination: {
            page: query.page,
            limit: query.limit,
            total,
            totalPages: Math.max(1, Math.ceil(total / query.limit)),
          },
        });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    "/transactions/:txId",
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const tx = await ledgerRepo.getLedgerTransactionById(String(req.params.txId));
        if (!tx) throw new NotFoundError("LedgerTransaction");

        if (!STAFF_READ_ROLES.includes(req.auth!.role)) {
          let ownsParticipant = false;
          for (const entry of tx.entries ?? []) {
            const w = await ledgerRepo.findWalletById(entry.walletId);
            if (w && w.ownerUserId === req.auth!.userId) {
              ownsParticipant = true;
              break;
            }
          }
          if (!ownsParticipant) {
            throw new ForbiddenError("You are not authorized to view this ledger transaction");
          }
        }

        res.status(200).json({ transaction: toLedgerTransactionDTO(tx) });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    "/trial-balance",
    requireAuth,
    requireRoles("OPERATIONS_ANALYST", "FINANCE_ADMIN", "PLATFORM_ADMIN"),
    async (_req: Request, res: Response, next: NextFunction) => {
      try {
        const rows = await ledgerRepo.getTrialBalance();
        res.status(200).json({
          data: rows,
          allBalanced: rows.every((r) => r.balanced),
        });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
