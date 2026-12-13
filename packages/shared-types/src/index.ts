import { z } from "zod";

export const USER_ROLES = [
  "CUSTOMER",
  "SUPPORT_AGENT",
  "OPERATIONS_ANALYST",
  "FINANCE_ADMIN",
  "PLATFORM_ADMIN",
] as const;

export type UserRole = (typeof USER_ROLES)[number];

export const USER_STATUSES = ["ACTIVE", "LOCKED", "SUSPENDED", "DEACTIVATED"] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const KYC_TIERS = ["TIER_1", "TIER_2", "TIER_3"] as const;
export type KycTier = (typeof KYC_TIERS)[number];

export const KYC_STATUSES = ["PENDING", "VERIFIED", "REJECTED"] as const;
export type KycStatus = (typeof KYC_STATUSES)[number];

export const CURRENCIES = ["USD", "EUR", "GBP"] as const;
export type CurrencyCode = (typeof CURRENCIES)[number];

/**
 * Monetary amounts are always represented as exact decimal strings (never JS float)
 * matching PostgreSQL NUMERIC(19, 4).
 */
export const MONEY_AMOUNT_REGEX = /^(0|[1-9]\d{0,14})(\.\d{1,4})?$/;

export const MoneyAmountSchema = z
  .string()
  .regex(MONEY_AMOUNT_REGEX, "Amount must be a non-negative decimal with up to 4 fractional digits");

export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
    details?: unknown;
    correlationId: string;
    timestamp: string;
  };
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export const RegisterSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z
    .string()
    .min(10, "Password must be at least 10 characters")
    .max(128)
    .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
    .regex(/[a-z]/, "Password must contain at least one lowercase letter")
    .regex(/[0-9]/, "Password must contain at least one number"),
  fullName: z.string().trim().min(2).max(150),
  phoneNumber: z.string().trim().min(7).max(32).optional(),
  countryCode: z.string().trim().length(2).toUpperCase().default("US"),
});

export const LoginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

export const MfaVerifySchema = z.object({
  challengeToken: z.string().min(16),
  code: z.string().trim().regex(/^\d{6}$/, "MFA code must be a 6-digit numeric code"),
});

export const RefreshTokenSchema = z.object({
  refreshToken: z.string().min(16),
});

export const ReauthSchema = z.object({
  password: z.string().min(1),
  actionScope: z.enum([
    "PROFILE_SENSITIVE_UPDATE",
    "MFA_TOGGLE",
    "ROLE_ASSIGNMENT",
    "TRANSFER_APPROVAL",
    "AGENT_APPROVAL",
  ]),
  mfaCode: z.string().trim().regex(/^\d{6}$/).optional(),
});

export const UpdateProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(150).optional(),
  phoneNumber: z.string().trim().min(7).max(32).nullable().optional(),
  countryCode: z.string().trim().length(2).toUpperCase().optional(),
  address: z
    .object({
      line1: z.string().trim().max(120).optional(),
      city: z.string().trim().max(80).optional(),
      postalCode: z.string().trim().max(24).optional(),
      country: z.string().trim().max(64).optional(),
    })
    .optional(),
});

export const AdminUpdateUserRoleSchema = z.object({
  role: z.enum(USER_ROLES),
  status: z.enum(USER_STATUSES).optional(),
});

export interface UserProfileDTO {
  userId: string;
  fullName: string;
  phoneNumber: string | null;
  kycTier: KycTier;
  kycStatus: KycStatus;
  countryCode: string;
  address: Record<string, string>;
  updatedAt: string;
}

export interface UserDTO {
  id: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  mfaEnabled: boolean;
  createdAt: string;
  updatedAt: string;
  profile: UserProfileDTO;
}

export interface AuthSessionResponse {
  mfaRequired?: boolean;
  challengeToken?: string;
  simulatedMfaCodeHint?: string;
  accessToken?: string;
  refreshToken?: string;
  expiresInSeconds?: number;
  user?: UserDTO;
}
