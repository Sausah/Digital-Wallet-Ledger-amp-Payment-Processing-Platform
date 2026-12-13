import {
  KycStatus,
  KycTier,
  UserDTO,
  UserProfileDTO,
  UserRole,
  UserStatus,
} from "@fincore/shared-types";

export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  status: UserStatus;
  mfaEnabled: boolean;
  mfaSecretSim: string | null;
  failedLoginAttempts: number;
  lockedUntil: Date | null;
  createdAt: Date;
  updatedAt: Date;
  profile: {
    userId: string;
    fullName: string;
    phoneNumber: string | null;
    kycTier: KycTier;
    kycStatus: KycStatus;
    countryCode: string;
    address: Record<string, string>;
    updatedAt: Date;
  };
}

export interface RefreshTokenRecord {
  id: string;
  userId: string;
  tokenHash: string;
  familyId: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedByTokenId: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: Date;
}

export interface SensitiveActionTokenRecord {
  id: string;
  userId: string;
  actionScope: string;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}

export interface AuditLogInput {
  correlationId: string;
  actorUserId: string | null;
  actorRole: UserRole | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  beforeState?: unknown;
  afterState?: unknown;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface AuditLogRecord {
  id: string;
  correlationId: string;
  actorUserId: string | null;
  actorRole: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  beforeState: unknown;
  afterState: unknown;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: Date;
}

export interface CreateUserInput {
  email: string;
  passwordHash: string;
  role?: UserRole;
  fullName: string;
  phoneNumber?: string | null;
  countryCode: string;
}

export interface UpdateProfileInput {
  fullName?: string;
  phoneNumber?: string | null;
  countryCode?: string;
  address?: Record<string, string>;
}

export interface AuthRepository {
  createUserWithProfile(input: CreateUserInput): Promise<UserRecord>;
  findUserByEmail(email: string): Promise<UserRecord | null>;
  findUserById(userId: string): Promise<UserRecord | null>;
  listUsers(params: {
    page: number;
    limit: number;
    role?: UserRole;
    status?: UserStatus;
    search?: string;
  }): Promise<{ items: UserRecord[]; total: number }>;
  recordFailedLogin(userId: string, attempts: number, lockedUntil: Date | null): Promise<void>;
  resetLoginFailures(userId: string): Promise<void>;
  updateMfa(userId: string, enabled: boolean, secretSim: string | null): Promise<UserRecord>;
  updateUserProfile(userId: string, input: UpdateProfileInput): Promise<UserRecord>;
  updateUserRoleAndStatus(
    userId: string,
    role: UserRole,
    status?: UserStatus
  ): Promise<UserRecord>;
  createRefreshToken(input: {
    userId: string;
    tokenHash: string;
    familyId: string;
    expiresAt: Date;
    ipAddress: string | null;
    userAgent: string | null;
  }): Promise<RefreshTokenRecord>;
  findRefreshTokenByHash(tokenHash: string): Promise<RefreshTokenRecord | null>;
  rotateRefreshToken(oldTokenId: string, newTokenId: string): Promise<void>;
  revokeRefreshToken(tokenId: string): Promise<void>;
  revokeRefreshTokenFamily(familyId: string): Promise<void>;
  createSensitiveActionToken(input: {
    userId: string;
    actionScope: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<SensitiveActionTokenRecord>;
  consumeSensitiveActionToken(
    userId: string,
    actionScope: string,
    tokenHash: string
  ): Promise<SensitiveActionTokenRecord | null>;
  insertAuditLog(input: AuditLogInput): Promise<AuditLogRecord>;
  listAuditLogs(params: {
    page: number;
    limit: number;
    actorUserId?: string;
    resourceType?: string;
  }): Promise<{ items: AuditLogRecord[]; total: number }>;
}

export function toUserDTO(record: UserRecord): UserDTO {
  const profile: UserProfileDTO = {
    userId: record.profile.userId,
    fullName: record.profile.fullName,
    phoneNumber: record.profile.phoneNumber,
    kycTier: record.profile.kycTier,
    kycStatus: record.profile.kycStatus,
    countryCode: record.profile.countryCode,
    address: record.profile.address,
    updatedAt: record.profile.updatedAt.toISOString(),
  };

  return {
    id: record.id,
    email: record.email,
    role: record.role,
    status: record.status,
    mfaEnabled: record.mfaEnabled,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    profile,
  };
}
