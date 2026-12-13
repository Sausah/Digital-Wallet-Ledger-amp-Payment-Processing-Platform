import {
  AdminUpdateUserRoleSchema,
  UpdateProfileSchema,
  USER_ROLES,
  USER_STATUSES,
} from "@fincore/shared-types";
import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import {
  authenticateJwt,
  requireRoles,
  requireSelfOrRoles,
  requireSensitiveReauth,
} from "../../middleware/auth";
import { validateBody, validateQuery } from "../../middleware/validate";
import { AuthService, RequestMeta } from "../auth/auth.service";
import { TokenService } from "../auth/token.service";
import { UsersService } from "./users.service";

const ListUsersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  role: z.enum(USER_ROLES).optional(),
  status: z.enum(USER_STATUSES).optional(),
  search: z.string().trim().max(100).optional(),
});

function getMeta(req: Request): RequestMeta {
  return {
    correlationId: req.correlationId,
    ipAddress: req.ip ?? null,
    userAgent: req.header("user-agent") ?? null,
  };
}

export function createUsersRouter(
  usersService: UsersService,
  authService: AuthService,
  tokenService: TokenService
): Router {
  const router = Router();
  const requireAuth = authenticateJwt(tokenService);

  router.get("/me", requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = await usersService.getUserById(req.auth!.userId);
      res.status(200).json({ user });
    } catch (err) {
      next(err);
    }
  });

  router.patch(
    "/me/profile",
    requireAuth,
    validateBody(UpdateProfileSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const user = await usersService.updateProfile(
          req.auth!.userId,
          req.auth!.role,
          req.auth!.userId,
          req.body,
          getMeta(req)
        );
        res.status(200).json({ user });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    "/",
    requireAuth,
    requireRoles("SUPPORT_AGENT", "OPERATIONS_ANALYST", "FINANCE_ADMIN", "PLATFORM_ADMIN"),
    validateQuery(ListUsersQuerySchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const query = ListUsersQuerySchema.parse(req.query);
        const result = await usersService.listUsers(query);
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    "/:userId",
    requireAuth,
    requireSelfOrRoles("userId", "SUPPORT_AGENT", "OPERATIONS_ANALYST", "FINANCE_ADMIN", "PLATFORM_ADMIN"),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const user = await usersService.getUserById(String(req.params.userId));
        res.status(200).json({ user });
      } catch (err) {
        next(err);
      }
    }
  );

  router.patch(
    "/:userId/role",
    requireAuth,
    requireRoles("PLATFORM_ADMIN"),
    requireSensitiveReauth(authService, "ROLE_ASSIGNMENT"),
    validateBody(AdminUpdateUserRoleSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const user = await usersService.updateRoleAndStatus(
          req.auth!.userId,
          req.auth!.role,
          String(req.params.userId),
          req.body,
          getMeta(req)
        );
        res.status(200).json({ user });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
