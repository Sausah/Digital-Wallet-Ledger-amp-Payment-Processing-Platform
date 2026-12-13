import {
  LoginSchema,
  MfaVerifySchema,
  ReauthSchema,
  RefreshTokenSchema,
  RegisterSchema,
} from "@fincore/shared-types";
import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { authenticateJwt, requireSensitiveReauth } from "../../middleware/auth";
import { validateBody } from "../../middleware/validate";
import { AuthService, RequestMeta } from "./auth.service";
import { TokenService } from "./token.service";

const ToggleMfaSchema = z.object({
  enabled: z.boolean(),
});

function getMeta(req: Request): RequestMeta {
  return {
    correlationId: req.correlationId,
    ipAddress: req.ip ?? null,
    userAgent: req.header("user-agent") ?? null,
  };
}

export function createAuthRouter(
  authService: AuthService,
  tokenService: TokenService,
  authRateLimiter: (req: Request, res: Response, next: NextFunction) => void
): Router {
  const router = Router();
  const requireAuth = authenticateJwt(tokenService);

  router.post(
    "/register",
    authRateLimiter,
    validateBody(RegisterSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const result = await authService.register(req.body, getMeta(req));
        res.status(201).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/login",
    authRateLimiter,
    validateBody(LoginSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const result = await authService.login(req.body, getMeta(req));
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/mfa/verify",
    authRateLimiter,
    validateBody(MfaVerifySchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const result = await authService.verifyMfa(req.body, getMeta(req));
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/refresh",
    validateBody(RefreshTokenSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const result = await authService.refresh(req.body.refreshToken, getMeta(req));
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/logout",
    requireAuth,
    validateBody(RefreshTokenSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        await authService.logout(req.body.refreshToken, req.auth!.userId, getMeta(req));
        res.status(204).send();
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/reauth",
    requireAuth,
    validateBody(ReauthSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const result = await authService.reauthenticate(req.auth!.userId, req.body, getMeta(req));
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/mfa/toggle",
    requireAuth,
    requireSensitiveReauth(authService, "MFA_TOGGLE"),
    validateBody(ToggleMfaSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const result = await authService.toggleMfa(req.auth!.userId, req.body.enabled, getMeta(req));
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
