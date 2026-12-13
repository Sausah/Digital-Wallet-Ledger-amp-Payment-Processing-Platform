import crypto from "node:crypto";
import { UserRole, UserStatus } from "@fincore/shared-types";
import { ConflictError } from "../../core/errors";
import {
  AuditLogInput,
  AuditLogRecord,
  AuthRepository,
  CreateUserInput,
  RefreshTokenRecord,
  SensitiveActionTokenRecord,
  UpdateProfileInput,
  UserRecord,
} from "./auth.repository";

/**
 * In-memory AuthRepository used strictly for isolated unit/Supertest runs
 * when no PostgreSQL instance is provisioned.
 */
export class InMemoryAuthRepository implements AuthRepository {
  private readonly users = new Map<string, UserRecord>();
  private readonly refreshTokens = new Map<string, RefreshTokenRecord>();
  private readonly sensitiveTokens = new Map<string, SensitiveActionTokenRecord>();
  private readonly auditLogs: AuditLogRecord[] = [];

  async createUserWithProfile(input: CreateUserInput): Promise<UserRecord> {
    const emailLower = input.email.toLowerCase();
    for (const existing of this.users.values()) {
      if (existing.email.toLowerCase() === emailLower) {
        throw new ConflictError("An account with this email already exists", "EMAIL_EXISTS");
      }
    }

    const now = new Date();
    const id = crypto.randomUUID();
    const record: UserRecord = {
      id,
      email: emailLower,
      passwordHash: input.passwordHash,
      role: input.role ?? "CUSTOMER",
      status: "ACTIVE",
      mfaEnabled: false,
      mfaSecretSim: null,
      failedLoginAttempts: 0,
      lockedUntil: null,
      createdAt: now,
      updatedAt: now,
      profile: {
        userId: id,
        fullName: input.fullName,
        phoneNumber: input.phoneNumber ?? null,
        kycTier: "TIER_1",
        kycStatus: "VERIFIED",
        countryCode: input.countryCode,
        address: {},
        updatedAt: now,
      },
    };
    this.users.set(id, structuredClone(record));
    return structuredClone(record);
  }

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    const target = email.toLowerCase();
    for (const user of this.users.values()) {
      if (user.email.toLowerCase() === target) {
        return structuredClone(user);
      }
    }
    return null;
  }

  async findUserById(userId: string): Promise<UserRecord | null> {
    const found = this.users.get(userId);
    return found ? structuredClone(found) : null;
  }

  async listUsers(params: {
    page: number;
    limit: number;
    role?: UserRole;
    status?: UserStatus;
    search?: string;
  }): Promise<{ items: UserRecord[]; total: number }> {
    let items = Array.from(this.users.values());
    if (params.role) items = items.filter((u) => u.role === params.role);
    if (params.status) items = items.filter((u) => u.status === params.status);
    if (params.search) {
      const q = params.search.toLowerCase();
      items = items.filter(
        (u) =>
          u.email.toLowerCase().includes(q) ||
          u.profile.fullName.toLowerCase().includes(q)
      );
    }
    items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const start = (params.page - 1) * params.limit;
    return {
      items: items.slice(start, start + params.limit).map((u) => structuredClone(u)),
      total: items.length,
    };
  }

  async recordFailedLogin(userId: string, attempts: number, lockedUntil: Date | null): Promise<void> {
    const user = this.users.get(userId);
    if (!user) return;
    user.failedLoginAttempts = attempts;
    user.lockedUntil = lockedUntil;
    user.updatedAt = new Date();
  }

  async resetLoginFailures(userId: string): Promise<void> {
    const user = this.users.get(userId);
    if (!user) return;
    user.failedLoginAttempts = 0;
    user.lockedUntil = null;
    user.updatedAt = new Date();
  }

  async updateMfa(userId: string, enabled: boolean, secretSim: string | null): Promise<UserRecord> {
    const user = this.users.get(userId);
    if (!user) throw new Error("User not found");
    user.mfaEnabled = enabled;
    user.mfaSecretSim = secretSim;
    user.updatedAt = new Date();
    return structuredClone(user);
  }

  async updateUserProfile(userId: string, input: UpdateProfileInput): Promise<UserRecord> {
    const user = this.users.get(userId);
    if (!user) throw new Error("User not found");
    if (input.fullName !== undefined) user.profile.fullName = input.fullName;
    if (input.phoneNumber !== undefined) user.profile.phoneNumber = input.phoneNumber;
    if (input.countryCode !== undefined) user.profile.countryCode = input.countryCode;
    if (input.address !== undefined) user.profile.address = { ...input.address };
    user.profile.updatedAt = new Date();
    user.updatedAt = new Date();
    return structuredClone(user);
  }

  async updateUserRoleAndStatus(
    userId: string,
    role: UserRole,
    status?: UserStatus
  ): Promise<UserRecord> {
    const user = this.users.get(userId);
    if (!user) throw new Error("User not found");
    user.role = role;
    if (status) user.status = status;
    user.updatedAt = new Date();
    return structuredClone(user);
  }

  async createRefreshToken(input: {
    userId: string;
    tokenHash: string;
    familyId: string;
    expiresAt: Date;
    ipAddress: string | null;
    userAgent: string | null;
  }): Promise<RefreshTokenRecord> {
    const record: RefreshTokenRecord = {
      id: crypto.randomUUID(),
      userId: input.userId,
      tokenHash: input.tokenHash,
      familyId: input.familyId,
      expiresAt: input.expiresAt,
      revokedAt: null,
      replacedByTokenId: null,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      createdAt: new Date(),
    };
    this.refreshTokens.set(record.id, structuredClone(record));
    return structuredClone(record);
  }

  async findRefreshTokenByHash(tokenHash: string): Promise<RefreshTokenRecord | null> {
    for (const token of this.refreshTokens.values()) {
      if (token.tokenHash === tokenHash) return structuredClone(token);
    }
    return null;
  }

  async rotateRefreshToken(oldTokenId: string, newTokenId: string): Promise<void> {
    const oldToken = this.refreshTokens.get(oldTokenId);
    if (oldToken) {
      oldToken.revokedAt = new Date();
      oldToken.replacedByTokenId = newTokenId;
    }
  }

  async revokeRefreshToken(tokenId: string): Promise<void> {
    const token = this.refreshTokens.get(tokenId);
    if (token && !token.revokedAt) token.revokedAt = new Date();
  }

  async revokeRefreshTokenFamily(familyId: string): Promise<void> {
    const now = new Date();
    for (const token of this.refreshTokens.values()) {
      if (token.familyId === familyId && !token.revokedAt) {
        token.revokedAt = now;
      }
    }
  }

  async createSensitiveActionToken(input: {
    userId: string;
    actionScope: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<SensitiveActionTokenRecord> {
    const record: SensitiveActionTokenRecord = {
      id: crypto.randomUUID(),
      userId: input.userId,
      actionScope: input.actionScope,
      tokenHash: input.tokenHash,
      expiresAt: input.expiresAt,
      usedAt: null,
      createdAt: new Date(),
    };
    this.sensitiveTokens.set(record.id, structuredClone(record));
    return structuredClone(record);
  }

  async consumeSensitiveActionToken(
    userId: string,
    actionScope: string,
    tokenHash: string
  ): Promise<SensitiveActionTokenRecord | null> {
    const now = Date.now();
    for (const token of this.sensitiveTokens.values()) {
      if (
        token.userId === userId &&
        token.actionScope === actionScope &&
        token.tokenHash === tokenHash &&
        token.usedAt === null &&
        token.expiresAt.getTime() > now
      ) {
        token.usedAt = new Date();
        return structuredClone(token);
      }
    }
    return null;
  }

  async insertAuditLog(input: AuditLogInput): Promise<AuditLogRecord> {
    const record: AuditLogRecord = {
      id: crypto.randomUUID(),
      correlationId: input.correlationId,
      actorUserId: input.actorUserId,
      actorRole: input.actorRole,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      beforeState: input.beforeState ?? null,
      afterState: input.afterState ?? null,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
      createdAt: new Date(),
    };
    this.auditLogs.push(structuredClone(record));
    return structuredClone(record);
  }

  async listAuditLogs(params: {
    page: number;
    limit: number;
    actorUserId?: string;
    resourceType?: string;
  }): Promise<{ items: AuditLogRecord[]; total: number }> {
    let items = [...this.auditLogs];
    if (params.actorUserId) items = items.filter((a) => a.actorUserId === params.actorUserId);
    if (params.resourceType) items = items.filter((a) => a.resourceType === params.resourceType);
    items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const start = (params.page - 1) * params.limit;
    return {
      items: items.slice(start, start + params.limit).map((a) => structuredClone(a)),
      total: items.length,
    };
  }
}
