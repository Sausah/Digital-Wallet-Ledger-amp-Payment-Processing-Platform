import { UserRole } from "@fincore/shared-types";
import { NextFunction, Request, Response } from "express";
import { ForbiddenError, ReauthRequiredError, UnauthorizedError } from "../core/errors";
import { TokenService } from "../modules/auth/token.service";
import { AuthService } from "../modules/auth/auth.service";

export interface AuthenticatedContext {
  userId: string;
  email: string;
  role: UserRole;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthenticatedContext;
    }
  }
}

export function authenticateJwt(tokenService: TokenService) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const header = req.header("authorization");
    if (!header || !header.startsWith("Bearer ")) {
      next(new UnauthorizedError("Missing or malformed Bearer authorization header"));
      return;
    }

    const token = header.slice("Bearer ".length).trim();
    try {
      const payload = tokenService.verifyAccessToken(token);
      req.auth = {
        userId: payload.sub,
        email: payload.email,
        role: payload.role,
      };
      next();
    } catch {
      next(new UnauthorizedError("Invalid or expired access token", "INVALID_ACCESS_TOKEN"));
    }
  };
}

export function requireRoles(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(new UnauthorizedError());
      return;
    }
    if (!allowedRoles.includes(req.auth.role)) {
      next(new ForbiddenError(`Role ${req.auth.role} is not permitted for this operation`));
      return;
    }
    next();
  };
}

/**
 * Resource-level authorization: permits if the caller owns the resource (req.params[paramKey] === req.auth.userId)
 * OR possesses one of the explicitly allowed staff roles.
 */
export function requireSelfOrRoles(paramKey: string, ...staffRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(new UnauthorizedError());
      return;
    }
    const targetUserId = req.params[paramKey];
    if (targetUserId === req.auth.userId || staffRoles.includes(req.auth.role)) {
      next();
      return;
    }
    next(new ForbiddenError("You are not authorized to access this user resource"));
  };
}

/**
 * Enforces sensitive-action re-authentication using a short-lived single-use X-Reauth-Token header.
 */
export function requireSensitiveReauth(authService: AuthService, actionScope: string) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    if (!req.auth) {
      next(new UnauthorizedError());
      return;
    }
    const reauthToken = req.header("x-reauth-token");
    if (!reauthToken) {
      next(new ReauthRequiredError(actionScope));
      return;
    }

    try {
      await authService.consumeSensitiveActionToken(req.auth.userId, actionScope, reauthToken);
      next();
    } catch (err) {
      next(err);
    }
  };
}
