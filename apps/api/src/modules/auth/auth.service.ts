import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { AuthSessionResponse, UserRole } from "@fincore/shared-types";
import { ApiEnv } from "../../config/env";
import {
  AccountLockedError,
  ForbiddenError,
  NotFoundError,
  ReauthRequiredError,
  UnauthorizedError,
} from "../../core/errors";
import { AuthRepository, toUserDTO, UserRecord } from "./auth.repository";
import { TokenService } from "./token.service";

const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;
const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface RequestMeta {
  correlationId: string;
  ipAddress: string | null;
  userAgent: string | null;
}

export class AuthService {
  private readonly bcryptRounds: number;

  constructor(
    private readonly repo: AuthRepository,
    private readonly tokenService: TokenService,
    private readonly env: ApiEnv
  ) {
    this.bcryptRounds = env.NODE_ENV === "test" ? 6 : 10;
  }

  async register(
    input: {
      email: string;
      password: string;
      fullName: string;
      phoneNumber?: string;
      countryCode: string;
      role?: UserRole;
    },
    meta: RequestMeta
  ): Promise<AuthSessionResponse> {
    const passwordHash = await bcrypt.hash(input.password, this.bcryptRounds);
    const user = await this.repo.createUserWithProfile({
      email: input.email,
      passwordHash,
      role: input.role ?? "CUSTOMER",
      fullName: input.fullName,
      phoneNumber: input.phoneNumber ?? null,
      countryCode: input.countryCode,
    });

    await this.repo.insertAuditLog({
      correlationId: meta.correlationId,
      actorUserId: user.id,
      actorRole: user.role,
      action: "USER_REGISTERED",
      resourceType: "USER",
      resourceId: user.id,
      afterState: { email: user.email, role: user.role },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return this.issueSessionTokens(user, crypto.randomUUID(), meta);
  }

  async login(
    input: { email: string; password: string },
    meta: RequestMeta
  ): Promise<AuthSessionResponse> {
    const user = await this.repo.findUserByEmail(input.email);
    if (!user) {
      throw new UnauthorizedError("Invalid email or password", "INVALID_CREDENTIALS");
    }

    if (user.status !== "ACTIVE") {
      throw new ForbiddenError(`Account is ${user.status.toLowerCase()}`, "ACCOUNT_INACTIVE");
    }

    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      throw new AccountLockedError(user.lockedUntil.toISOString());
    }

    const passwordMatch = await bcrypt.compare(input.password, user.passwordHash);
    if (!passwordMatch) {
      const nextAttempts = user.failedLoginAttempts + 1;
      const lockedUntil =
        nextAttempts >= MAX_FAILED_LOGIN_ATTEMPTS
          ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000)
          : null;
      await this.repo.recordFailedLogin(user.id, nextAttempts, lockedUntil);
      await this.repo.insertAuditLog({
        correlationId: meta.correlationId,
        actorUserId: user.id,
        actorRole: user.role,
        action: lockedUntil ? "USER_LOCKED_OUT" : "USER_LOGIN_FAILED",
        resourceType: "USER",
        resourceId: user.id,
        afterState: { failedLoginAttempts: nextAttempts },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      if (lockedUntil) {
        throw new AccountLockedError(lockedUntil.toISOString());
      }
      throw new UnauthorizedError("Invalid email or password", "INVALID_CREDENTIALS");
    }

    if (user.failedLoginAttempts > 0 || user.lockedUntil) {
      await this.repo.resetLoginFailures(user.id);
    }

    if (user.mfaEnabled && user.mfaSecretSim) {
      const challengeToken = this.tokenService.signMfaChallengeToken(user.id, user.email);
      const simulatedMfaCodeHint =
        this.env.NODE_ENV !== "production"
          ? this.tokenService.computeSimulatedTotp(user.mfaSecretSim)
          : undefined;

      return {
        mfaRequired: true,
        challengeToken,
        ...(simulatedMfaCodeHint ? { simulatedMfaCodeHint } : {}),
      };
    }

    await this.repo.insertAuditLog({
      correlationId: meta.correlationId,
      actorUserId: user.id,
      actorRole: user.role,
      action: "USER_LOGIN",
      resourceType: "USER",
      resourceId: user.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return this.issueSessionTokens(user, crypto.randomUUID(), meta);
  }

  async verifyMfa(
    input: { challengeToken: string; code: string },
    meta: RequestMeta
  ): Promise<AuthSessionResponse> {
    let payload;
    try {
      payload = this.tokenService.verifyMfaChallengeToken(input.challengeToken);
    } catch {
      throw new UnauthorizedError("Invalid or expired MFA challenge", "INVALID_MFA_CHALLENGE");
    }

    const user = await this.repo.findUserById(payload.sub);
    if (!user || !user.mfaEnabled || !user.mfaSecretSim) {
      throw new UnauthorizedError("MFA is not active for this account");
    }

    if (!this.tokenService.verifySimulatedTotp(user.mfaSecretSim, input.code)) {
      throw new UnauthorizedError("Invalid MFA verification code", "INVALID_MFA_CODE");
    }

    await this.repo.insertAuditLog({
      correlationId: meta.correlationId,
      actorUserId: user.id,
      actorRole: user.role,
      action: "USER_MFA_VERIFIED",
      resourceType: "USER",
      resourceId: user.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return this.issueSessionTokens(user, crypto.randomUUID(), meta);
  }

  async refresh(refreshTokenRaw: string, meta: RequestMeta): Promise<AuthSessionResponse> {
    const tokenHash = this.tokenService.hashToken(refreshTokenRaw);
    const existing = await this.repo.findRefreshTokenByHash(tokenHash);
    if (!existing) {
      throw new UnauthorizedError("Invalid refresh token", "INVALID_REFRESH_TOKEN");
    }

    if (existing.revokedAt !== null) {
      // Reuse detection: revoke the entire token family immediately.
      await this.repo.revokeRefreshTokenFamily(existing.familyId);
      await this.repo.insertAuditLog({
        correlationId: meta.correlationId,
        actorUserId: existing.userId,
        actorRole: null,
        action: "REFRESH_TOKEN_REUSE_DETECTED",
        resourceType: "SESSION_FAMILY",
        resourceId: existing.familyId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw new UnauthorizedError(
        "Refresh token reuse detected; session family revoked",
        "TOKEN_REUSE_DETECTED"
      );
    }

    if (existing.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedError("Refresh token has expired", "REFRESH_TOKEN_EXPIRED");
    }

    const user = await this.repo.findUserById(existing.userId);
    if (!user || user.status !== "ACTIVE") {
      throw new UnauthorizedError("User session is no longer active");
    }

    const nextRawRefresh = this.tokenService.generateOpaqueToken();
    const nextHash = this.tokenService.hashToken(nextRawRefresh);
    const created = await this.repo.createRefreshToken({
      userId: user.id,
      tokenHash: nextHash,
      familyId: existing.familyId,
      expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
    await this.repo.rotateRefreshToken(existing.id, created.id);

    const accessToken = this.tokenService.signAccessToken(user.id, user.email, user.role);
    return {
      accessToken,
      refreshToken: nextRawRefresh,
      expiresInSeconds: 900,
      user: toUserDTO(user),
    };
  }

  async logout(refreshTokenRaw: string, actorUserId: string, meta: RequestMeta): Promise<void> {
    const tokenHash = this.tokenService.hashToken(refreshTokenRaw);
    const existing = await this.repo.findRefreshTokenByHash(tokenHash);
    if (existing && existing.userId === actorUserId) {
      await this.repo.revokeRefreshTokenFamily(existing.familyId);
    }

    await this.repo.insertAuditLog({
      correlationId: meta.correlationId,
      actorUserId,
      actorRole: null,
      action: "USER_LOGOUT",
      resourceType: "SESSION",
      resourceId: existing?.familyId ?? null,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
  }

  async reauthenticate(
    userId: string,
    input: { password: string; actionScope: string; mfaCode?: string },
    meta: RequestMeta
  ): Promise<{ reauthToken: string; actionScope: string; expiresInSeconds: number }> {
    const user = await this.repo.findUserById(userId);
    if (!user) throw new NotFoundError("User");

    const ok = await bcrypt.compare(input.password, user.passwordHash);
    if (!ok) {
      throw new UnauthorizedError("Password verification failed", "INVALID_CREDENTIALS");
    }

    if (user.mfaEnabled && user.mfaSecretSim) {
      if (!input.mfaCode || !this.tokenService.verifySimulatedTotp(user.mfaSecretSim, input.mfaCode)) {
        throw new UnauthorizedError("Valid MFA code required for re-authentication", "INVALID_MFA_CODE");
      }
    }

    const rawToken = this.tokenService.generateOpaqueToken();
    const tokenHash = this.tokenService.hashToken(rawToken);
    const ttlSeconds = this.env.REAUTH_TOKEN_TTL_SECONDS;
    await this.repo.createSensitiveActionToken({
      userId: user.id,
      actionScope: input.actionScope,
      tokenHash,
      expiresAt: new Date(Date.now() + ttlSeconds * 1000),
    });

    await this.repo.insertAuditLog({
      correlationId: meta.correlationId,
      actorUserId: user.id,
      actorRole: user.role,
      action: "SENSITIVE_ACTION_REAUTH",
      resourceType: "USER",
      resourceId: user.id,
      afterState: { actionScope: input.actionScope },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return {
      reauthToken: rawToken,
      actionScope: input.actionScope,
      expiresInSeconds: ttlSeconds,
    };
  }

  async consumeSensitiveActionToken(
    userId: string,
    actionScope: string,
    rawToken: string
  ): Promise<void> {
    const tokenHash = this.tokenService.hashToken(rawToken);
    const consumed = await this.repo.consumeSensitiveActionToken(userId, actionScope, tokenHash);
    if (!consumed) {
      throw new ReauthRequiredError(actionScope);
    }
  }

  async toggleMfa(
    userId: string,
    enabled: boolean,
    meta: RequestMeta
  ): Promise<{ mfaEnabled: boolean; simulatedMfaCodeHint?: string }> {
    const user = await this.repo.findUserById(userId);
    if (!user) throw new NotFoundError("User");

    const secret = enabled ? this.tokenService.generateMfaSecretSim() : null;
    const updated = await this.repo.updateMfa(userId, enabled, secret);

    await this.repo.insertAuditLog({
      correlationId: meta.correlationId,
      actorUserId: userId,
      actorRole: user.role,
      action: enabled ? "MFA_ENABLED" : "MFA_DISABLED",
      resourceType: "USER",
      resourceId: userId,
      beforeState: { mfaEnabled: user.mfaEnabled },
      afterState: { mfaEnabled: updated.mfaEnabled },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return {
      mfaEnabled: updated.mfaEnabled,
      ...(enabled && secret && this.env.NODE_ENV !== "production"
        ? { simulatedMfaCodeHint: this.tokenService.computeSimulatedTotp(secret) }
        : {}),
    };
  }

  private async issueSessionTokens(
    user: UserRecord,
    familyId: string,
    meta: RequestMeta
  ): Promise<AuthSessionResponse> {
    const accessToken = this.tokenService.signAccessToken(user.id, user.email, user.role);
    const refreshToken = this.tokenService.generateOpaqueToken();
    const tokenHash = this.tokenService.hashToken(refreshToken);

    await this.repo.createRefreshToken({
      userId: user.id,
      tokenHash,
      familyId,
      expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return {
      mfaRequired: false,
      accessToken,
      refreshToken,
      expiresInSeconds: 900,
      user: toUserDTO(user),
    };
  }
}
