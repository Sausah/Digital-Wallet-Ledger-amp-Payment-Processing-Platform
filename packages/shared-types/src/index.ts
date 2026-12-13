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

export const WALLET_TYPES = [
  "CUSTOMER",
  "SYSTEM_CLEARING",
  "SYSTEM_FEES",
  "SYSTEM_ESCROW",
  "SYSTEM_RESERVE",
] as const;
export type WalletType = (typeof WALLET_TYPES)[number];

export const WALLET_STATUSES = ["ACTIVE", "FROZEN", "CLOSED"] as const;
export type WalletStatus = (typeof WALLET_STATUSES)[number];

export const BENEFICIARY_STATUSES = ["PENDING", "VERIFIED", "REMOVED"] as const;
export type BeneficiaryStatus = (typeof BENEFICIARY_STATUSES)[number];

export const LEDGER_TX_TYPES = [
  "DEPOSIT",
  "WITHDRAWAL",
  "TRANSFER",
  "PAYMENT_INTENT",
  "REFUND",
  "REVERSAL",
  "FEE",
  "ADJUSTMENT",
] as const;
export type LedgerTxType = (typeof LEDGER_TX_TYPES)[number];

export const LEDGER_TX_STATUSES = [
  "PENDING",
  "POSTED",
  "SETTLED",
  "FAILED",
  "REVERSED",
] as const;
export type LedgerTxStatus = (typeof LEDGER_TX_STATUSES)[number];

export const CreateWalletSchema = z.object({
  currency: z.enum(CURRENCIES),
});

export const UpdateWalletStatusSchema = z.object({
  status: z.enum(WALLET_STATUSES),
  reason: z.string().trim().min(3).max(240).optional(),
});

export const CreateBeneficiarySchema = z.object({
  nickname: z.string().trim().min(2).max(80),
  recipientName: z.string().trim().min(2).max(150),
  accountIdentifier: z.string().trim().min(4).max(64),
  routingCodeSim: z.string().trim().max(32).optional(),
  currency: z.enum(CURRENCIES),
});

export const SimulatedDepositSchema = z.object({
  amount: MoneyAmountSchema,
  description: z.string().trim().max(240).default("Simulated ACH/Card Deposit"),
});

export const SimulatedWithdrawalSchema = z.object({
  amount: MoneyAmountSchema,
  beneficiaryId: z.string().uuid().optional(),
  description: z.string().trim().max(240).default("Simulated Payout Withdrawal"),
});

export interface WalletDTO {
  id: string;
  ownerUserId: string | null;
  accountNumber: string;
  walletType: WalletType;
  currency: CurrencyCode;
  status: WalletStatus;
  balance: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface BeneficiaryDTO {
  id: string;
  ownerUserId: string;
  nickname: string;
  recipientName: string;
  accountIdentifier: string;
  routingCodeSim: string | null;
  currency: CurrencyCode;
  status: BeneficiaryStatus;
  createdAt: string;
  updatedAt: string;
}

export interface LedgerEntryDTO {
  id: string;
  transactionId: string;
  walletId: string;
  entryType: "DEBIT" | "CREDIT";
  amount: string;
  currency: CurrencyCode;
  balanceAfter: string;
  createdAt: string;
}

export interface LedgerTransactionDTO {
  id: string;
  referenceCode: string;
  txType: LedgerTxType;
  status: LedgerTxStatus;
  idempotencyKey: string | null;
  initiatedByUserId: string | null;
  description: string;
  metadata: Record<string, unknown>;
  postedAt: string | null;
  createdAt: string;
  entries?: LedgerEntryDTO[];
}

export interface TrialBalanceRowDTO {
  currency: CurrencyCode;
  totalDebits: string;
  totalCredits: string;
  balanced: boolean;
}

