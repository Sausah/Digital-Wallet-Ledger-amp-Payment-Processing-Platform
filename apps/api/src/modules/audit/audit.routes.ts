import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { authenticateJwt, requireRoles } from "../../middleware/auth";
import { validateQuery } from "../../middleware/validate";
import { AuthRepository } from "../auth/auth.repository";
import { TokenService } from "../auth/token.service";

const AuditQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  actorUserId: z.string().uuid().optional(),
  resourceType: z.string().trim().max(48).optional(),
});

export function createAuditRouter(
  repo: AuthRepository,
  tokenService: TokenService
): Router {
  const router = Router();
  const requireAuth = authenticateJwt(tokenService);

  router.get(
    "/",
    requireAuth,
    requireRoles("OPERATIONS_ANALYST", "FINANCE_ADMIN", "PLATFORM_ADMIN"),
    validateQuery(AuditQuerySchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const query = AuditQuerySchema.parse(req.query);
        const { items, total } = await repo.listAuditLogs(query);
        res.status(200).json({
          data: items.map((item) => ({
            ...item,
            createdAt: item.createdAt.toISOString(),
          })),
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

  return router;
}
