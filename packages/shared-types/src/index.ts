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

export const TRANSFER_STATUSES = [
  "INITIATED",
  "PROCESSING",
  "COMPLETED",
  "FAILED",
  "REVERSED",
] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];

export const PAYMENT_INTENT_STATUSES = [
  "CREATED",
  "REQUIRES_ACTION",
  "AUTHORIZED",
  "CAPTURED",
  "CANCELLED",
  "REFUNDED",
  "FAILED",
] as const;
export type PaymentIntentStatus = (typeof PAYMENT_INTENT_STATUSES)[number];

export const DISPUTE_STATUSES = [
  "OPEN",
  "UNDER_REVIEW",
  "RESOLVED_WON",
  "RESOLVED_LOST",
  "CLOSED",
] as const;
export type DisputeStatus = (typeof DISPUTE_STATUSES)[number];

export const CreateTransferSchema = z.object({
  senderWalletId: z.string().uuid(),
  receiverWalletId: z.string().uuid(),
  beneficiaryId: z.string().uuid().optional(),
  amount: MoneyAmountSchema,
  description: z.string().trim().max(240).default("Wallet-to-wallet transfer"),
});

export const CreatePaymentIntentSchema = z.object({
  merchantWalletId: z.string().uuid(),
  customerWalletId: z.string().uuid().optional(),
  amount: MoneyAmountSchema,
  currency: z.enum(CURRENCIES),
  captureMethod: z.enum(["AUTOMATIC", "MANUAL"]).default("AUTOMATIC"),
  description: z.string().trim().max(240).default("Simulated merchant checkout"),
});

export const AuthorizePaymentIntentSchema = z.object({
  customerWalletId: z.string().uuid(),
});

export const CreateRefundReversalSchema = z.object({
  kind: z.enum(["REFUND", "REVERSAL"]),
  originalTransactionId: z.string().uuid(),
  amount: MoneyAmountSchema.optional(),
  reason: z.string().trim().min(3).max(240),
});

export const CreateDisputeSchema = z.object({
  transactionId: z.string().uuid(),
  paymentIntentId: z.string().uuid().optional(),
  reasonCode: z.enum([
    "UNAUTHORIZED_TX",
    "DUPLICATE_CHARGE",
    "SERVICE_NOT_RECEIVED",
    "AMOUNT_INCORRECT",
    "OTHER",
  ]),
  evidence: z.record(z.unknown()).default({}),
});

export const UpdateDisputeSchema = z.object({
  status: z.enum(DISPUTE_STATUSES),
  resolutionNotes: z.string().trim().max(500).optional(),
  assignedToUserId: z.string().uuid().optional(),
});

export const RunReconciliationSchema = z.object({
  runDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format"),
  sourceName: z.string().trim().min(2).max(64).default("SYNTHETIC_GATEWAY_BATCH"),
  externalRecords: z.array(
    z.object({
      externalReference: z.string().trim().min(2).max(128),
      amount: MoneyAmountSchema,
      currency: z.enum(CURRENCIES),
    })
  ),
});

export const ResolveReconciliationItemSchema = z.object({
  status: z.enum(["RESOLVED", "UNRESOLVED"]),
  notes: z.string().trim().min(2).max(300),
});

export interface TransferDTO {
  id: string;
  senderWalletId: string;
  receiverWalletId: string;
  beneficiaryId: string | null;
  amount: string;
  currency: CurrencyCode;
  status: TransferStatus;
  ledgerTransactionId: string | null;
  idempotencyKey: string;
  initiatedByUserId: string;
  failureReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentIntentDTO {
  id: string;
  merchantWalletId: string;
  customerWalletId: string | null;
  amount: string;
  currency: CurrencyCode;
  status: PaymentIntentStatus;
  captureMethod: "AUTOMATIC" | "MANUAL";
  idempotencyKey: string;
  ledgerTransactionId: string | null;
  description: string;
  authorizedAt: string | null;
  capturedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RefundReversalDTO {
  id: string;
  kind: "REFUND" | "REVERSAL";
  originalTransactionId: string;
  originalPaymentIntentId: string | null;
  reversalTransactionId: string | null;
  amount: string;
  currency: CurrencyCode;
  reason: string;
  status: "PENDING" | "COMPLETED" | "REJECTED";
  initiatedByUserId: string;
  approvedByUserId: string | null;
  createdAt: string;
}

export interface DisputeDTO {
  id: string;
  transactionId: string;
  paymentIntentId: string | null;
  openedByUserId: string;
  assignedToUserId: string | null;
  reasonCode: string;
  evidence: Record<string, unknown>;
  status: DisputeStatus;
  resolutionNotes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReconciliationItemDTO {
  id: string;
  runId: string;
  ledgerTransactionId: string | null;
  externalReference: string | null;
  ledgerAmount: string | null;
  externalAmount: string | null;
  discrepancyType: "NONE" | "AMOUNT_MISMATCH" | "MISSING_EXTERNAL" | "MISSING_LEDGER";
  status: "MATCHED" | "UNRESOLVED" | "RESOLVED";
  notes: string | null;
  createdAt: string;
}

export interface ReconciliationRunDTO {
  id: string;
  runDate: string;
  sourceName: string;
  totalRecords: number;
  matchedCount: number;
  discrepancyCount: number;
  status: "RUNNING" | "COMPLETED" | "FAILED";
  startedByUserId: string | null;
  createdAt: string;
  completedAt: string | null;
  items?: ReconciliationItemDTO[];
}

export interface FinancialStatementDTO {
  walletId: string;
  accountNumber: string;
  currency: CurrencyCode;
  periodStart: string;
  periodEnd: string;
  openingBalance: string;
  totalCredits: string;
  totalDebits: string;
  closingBalance: string;
  entryCount: number;
  entries: LedgerEntryDTO[];
}

export const RISK_SEVERITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
export type RiskSeverity = (typeof RISK_SEVERITIES)[number];

export const RISK_ALERT_STATUSES = [
  "OPEN",
  "INVESTIGATING",
  "ESCALATED",
  "DISMISSED",
  "CONFIRMED_FRAUD",
] as const;
export type RiskAlertStatus = (typeof RISK_ALERT_STATUSES)[number];

export const EvaluateRiskSchema = z.object({
  userId: z.string().uuid(),
  walletId: z.string().uuid(),
  transactionId: z.string().uuid().optional(),
  txType: z.string().trim().min(1).max(32).default("TRANSFER"),
  amount: MoneyAmountSchema,
  currency: z.enum(CURRENCIES),
  txCountLastHour: z.coerce.number().int().min(0).default(0),
  historicalAmounts: z.array(MoneyAmountSchema).default([]),
  isNewCounterparty: z.boolean().default(false),
  isCrossBorder: z.boolean().default(false),
});

export const UpdateRiskAlertSchema = z.object({
  status: z.enum(RISK_ALERT_STATUSES),
  assignedAnalystId: z.string().uuid().optional(),
});

export const FeePreviewSchema = z.object({
  grossAmount: MoneyAmountSchema,
  feeBps: z.coerce.number().int().min(0).max(10000).default(150),
  fixedFee: MoneyAmountSchema.default("0.0000"),
});

export interface RiskAlertDTO {
  id: string;
  userId: string;
  walletId: string | null;
  transactionId: string | null;
  alertType: string;
  severity: RiskSeverity;
  riskScore: string;
  ruleTriggers: Array<{ ruleCode: string; weight: string; detail: string }>;
  status: RiskAlertStatus;
  assignedAnalystId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RiskEvaluationDTO {
  riskScore: string;
  severity: RiskSeverity;
  recommendedAction: string;
  shouldCreateAlert: boolean;
  alertType: string;
  triggers: Array<{ ruleCode: string; weight: string; detail: string }>;
  alert?: RiskAlertDTO;
}

export interface FeePreviewDTO {
  grossAmount: string;
  feeAmount: string;
  netAmount: string;
}

export const AiQuerySchema = z.object({
  conversationId: z.string().uuid().optional(),
  question: z.string().trim().min(2).max(2000),
  promptVersion: z.string().trim().max(32).optional(),
});

export const AiFeedbackSchema = z.object({
  rating: z.union([z.literal(1), z.literal(-1)]),
  comment: z.string().trim().max(500).optional(),
});

export const StartAgentWorkflowSchema = z.object({
  workflowType: z.enum([
    "FREEZE_WALLET",
    "UNFREEZE_WALLET",
    "ESCALATE_RISK_ALERT",
    "RESOLVE_DISPUTE",
    "PROPOSE_REFUND",
  ]),
  requestText: z.string().trim().min(3).max(2000),
  targetResourceId: z.string().uuid(),
  parameters: z.record(z.unknown()).default({}),
  simulateTransientFailure: z.boolean().default(false),
});

export const AgentApprovalDecisionSchema = z.object({
  decision: z.enum(["APPROVED", "REJECTED"]),
  decisionNotes: z.string().trim().max(500).optional(),
});

export interface AiEvidenceRefDTO {
  recordId: string;
  recordType: string;
  title: string;
  score: string;
}

export interface AiMessageDTO {
  id: string;
  conversationId: string;
  role: "USER" | "ASSISTANT" | "SYSTEM" | "TOOL";
  content: string;
  evidenceRefs: AiEvidenceRefDTO[];
  modelProvider: string | null;
  modelName: string | null;
  tokenUsage: Record<string, number>;
  latencyMs: number | null;
  createdAt: string;
}

export interface AiConversationDTO {
  id: string;
  userId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages?: AiMessageDTO[];
}

export interface AgentWorkflowDTO {
  id: string;
  workflowType: string;
  initiatedByUserId: string;
  targetResourceType: string;
  targetResourceId: string | null;
  currentStep: string;
  status: string;
  proposedAction: Record<string, unknown> | null;
  riskSummary: string | null;
  approvalDecision: "PENDING" | "APPROVED" | "REJECTED";
  reviewerUserId: string | null;
  decisionNotes: string | null;
  errorMessage: string | null;
  checkpointVersion: number;
  checkpoints: Array<{
    checkpointVersion: number;
    stepName: string;
    createdAt: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

export const NOTIFICATION_CHANNELS = ["IN_APP", "EMAIL_SIM", "WEBHOOK_SIM"] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export const SimulateWebhookSchema = z.object({
  provider: z.string().trim().min(2).max(64).default("FINCORE_SIM_GATEWAY"),
  externalEventId: z.string().trim().min(4).max(128),
  eventType: z.enum([
    "payment_intent.settled",
    "payment_intent.failed",
    "payout.completed",
  ]),
  paymentIntentId: z.string().uuid().optional(),
  userId: z.string().uuid().optional(),
  amount: MoneyAmountSchema.optional(),
  currency: z.enum(CURRENCIES).optional(),
});

export interface NotificationDTO {
  id: string;
  userId: string;
  channel: NotificationChannel;
  title: string;
  body: string;
  category: string;
  isRead: boolean;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface WebhookEventDTO {
  id: string;
  provider: string;
  externalEventId: string;
  eventType: string;
  signatureValid: boolean;
  processingStatus: "RECEIVED" | "PROCESSING" | "PROCESSED" | "FAILED" | "DUPLICATE";
  errorMessage: string | null;
  receivedAt: string;
  processedAt: string | null;
}




