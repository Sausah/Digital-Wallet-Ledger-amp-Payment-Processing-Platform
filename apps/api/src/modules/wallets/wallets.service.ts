import crypto from "node:crypto";
import {
  CurrencyCode,
  LedgerEntryDTO,
  LedgerTransactionDTO,
  PaginationMeta,
  UserRole,
  WalletDTO,
  WalletStatus,
} from "@fincore/shared-types";
import { BusinessRuleError, ForbiddenError, NotFoundError } from "../../core/errors";
import { AuthRepository } from "../auth/auth.repository";
import { RequestMeta } from "../auth/auth.service";
import {
  LedgerRepository,
  toLedgerEntryDTO,
  toLedgerTransactionDTO,
  toWalletDTO,
} from "../ledger/ledger.repository";
import { formatMicrosToMoney, parseMoneyToMicros } from "../ledger/money";

const STAFF_READ_ROLES: UserRole[] = [
  "SUPPORT_AGENT",
  "OPERATIONS_ANALYST",
  "FINANCE_ADMIN",
  "PLATFORM_ADMIN",
];

function hashPayload(payload: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function generateAccountNumber(currency: CurrencyCode): string {
  const rand = crypto.randomBytes(4).toString("hex").toUpperCase();
  return `FC-${currency}-${rand}`;
}

function generateReferenceCode(prefix: string): string {
  const rand = crypto.randomBytes(4).toString("hex").toUpperCase();
  return `${prefix}-${Date.now()}-${rand}`;
}

export class WalletsService {
  constructor(
    private readonly ledgerRepo: LedgerRepository,
    private readonly authRepo: AuthRepository
  ) {}

  async createWallet(
    actorUserId: string,
    actorRole: UserRole,
    currency: CurrencyCode,
    meta: RequestMeta
  ): Promise<WalletDTO> {
    const wallet = await this.ledgerRepo.createWallet({
      ownerUserId: actorUserId,
      accountNumber: generateAccountNumber(currency),
      walletType: "CUSTOMER",
      currency,
    });

    await this.authRepo.insertAuditLog({
      correlationId: meta.correlationId,
      actorUserId,
      actorRole,
      action: "WALLET_CREATED",
      resourceType: "WALLET",
      resourceId: wallet.id,
      afterState: { accountNumber: wallet.accountNumber, currency },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return toWalletDTO(wallet);
  }

  async listWallets(
    actorUserId: string,
    actorRole: UserRole,
    params: {
      ownerUserId?: string;
      currency?: CurrencyCode;
      status?: WalletStatus;
      page: number;
      limit: number;
    }
  ): Promise<{ data: WalletDTO[]; pagination: PaginationMeta }> {
    const effectiveOwnerId = STAFF_READ_ROLES.includes(actorRole)
      ? params.ownerUserId
      : actorUserId;

    const { items, total } = await this.ledgerRepo.listWallets({
      ownerUserId: effectiveOwnerId,
      currency: params.currency,
      status: params.status,
      page: params.page,
      limit: params.limit,
    });

    return {
      data: items.map(toWalletDTO),
      pagination: {
        page: params.page,
        limit: params.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / params.limit)),
      },
    };
  }

  async getWalletById(
    actorUserId: string,
    actorRole: UserRole,
    walletId: string
  ): Promise<WalletDTO> {
    const wallet = await this.ledgerRepo.findWalletById(walletId);
    if (!wallet) throw new NotFoundError("Wallet");
    if (wallet.ownerUserId !== actorUserId && !STAFF_READ_ROLES.includes(actorRole)) {
      throw new ForbiddenError("You do not have permission to view this wallet");
    }
    return toWalletDTO(wallet);
  }

  async updateWalletStatus(
    actorUserId: string,
    actorRole: UserRole,
    walletId: string,
    status: WalletStatus,
    reason: string | undefined,
    meta: RequestMeta
  ): Promise<WalletDTO> {
    const existing = await this.ledgerRepo.findWalletById(walletId);
    if (!existing) throw new NotFoundError("Wallet");
    if (existing.walletType !== "CUSTOMER") {
      throw new BusinessRuleError(
        "SYSTEM_WALLET_IMMUTABLE",
        "System treasury and clearing wallets cannot change status"
      );
    }

    const updated = await this.ledgerRepo.updateWalletStatus(walletId, status);
    await this.authRepo.insertAuditLog({
      correlationId: meta.correlationId,
      actorUserId,
      actorRole,
      action: "WALLET_STATUS_UPDATED",
      resourceType: "WALLET",
      resourceId: walletId,
      beforeState: { status: existing.status },
      afterState: { status: updated.status, reason: reason ?? null },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return toWalletDTO(updated);
  }

  async depositSimulated(
    actorUserId: string,
    actorRole: UserRole,
    walletId: string,
    input: { amount: string; description: string },
    idempotencyKey: string,
    meta: RequestMeta
  ): Promise<{ wallet: WalletDTO; transaction: LedgerTransactionDTO; replayed: boolean }> {
    const targetWallet = await this.ledgerRepo.findWalletById(walletId);
    if (!targetWallet) throw new NotFoundError("Wallet");
    if (
      targetWallet.ownerUserId !== actorUserId &&
      actorRole !== "FINANCE_ADMIN" &&
      actorRole !== "PLATFORM_ADMIN"
    ) {
      throw new ForbiddenError("You are not authorized to deposit into this wallet");
    }

    const normalizedAmount = formatMicrosToMoney(parseMoneyToMicros(input.amount));
    const clearingWallet = await this.ledgerRepo.ensureSystemWallet(
      "SYSTEM_CLEARING",
      targetWallet.currency
    );

    const requestHash = hashPayload({
      action: "DEPOSIT",
      walletId,
      amount: normalizedAmount,
      description: input.description,
    });

    const result = await this.ledgerRepo.postBalancedTransaction({
      referenceCode: generateReferenceCode("DEP"),
      txType: "DEPOSIT",
      idempotencyKey,
      idempotencyScope: `WALLET_DEPOSIT:${walletId}`,
      requestHash,
      initiatedByUserId: actorUserId,
      description: input.description,
      metadata: { simulatedChannel: "SYNTHETIC_ACH" },
      postings: [
        {
          walletId: clearingWallet.id,
          entryType: "DEBIT",
          amount: normalizedAmount,
          currency: targetWallet.currency,
        },
        {
          walletId: targetWallet.id,
          entryType: "CREDIT",
          amount: normalizedAmount,
          currency: targetWallet.currency,
        },
      ],
      correlationId: meta.correlationId,
      actorRole,
    });

    const updatedTarget = result.wallets.find((w) => w.id === targetWallet.id) ?? targetWallet;
    return {
      wallet: toWalletDTO(updatedTarget),
      transaction: toLedgerTransactionDTO(result.transaction),
      replayed: result.replayed,
    };
  }

  async withdrawSimulated(
    actorUserId: string,
    actorRole: UserRole,
    walletId: string,
    input: { amount: string; beneficiaryId?: string; description: string },
    idempotencyKey: string,
    meta: RequestMeta
  ): Promise<{ wallet: WalletDTO; transaction: LedgerTransactionDTO; replayed: boolean }> {
    const sourceWallet = await this.ledgerRepo.findWalletById(walletId);
    if (!sourceWallet) throw new NotFoundError("Wallet");
    if (
      sourceWallet.ownerUserId !== actorUserId &&
      actorRole !== "FINANCE_ADMIN" &&
      actorRole !== "PLATFORM_ADMIN"
    ) {
      throw new ForbiddenError("You are not authorized to withdraw from this wallet");
    }

    if (input.beneficiaryId) {
      const beneficiary = await this.ledgerRepo.findBeneficiaryById(input.beneficiaryId);
      if (!beneficiary || beneficiary.status === "REMOVED") {
        throw new NotFoundError("Beneficiary");
      }
      if (beneficiary.ownerUserId !== sourceWallet.ownerUserId) {
        throw new ForbiddenError("Beneficiary does not belong to wallet owner");
      }
      if (beneficiary.currency !== sourceWallet.currency) {
        throw new BusinessRuleError(
          "CURRENCY_MISMATCH",
          `Beneficiary currency ${beneficiary.currency} does not match wallet ${sourceWallet.currency}`
        );
      }
    }

    const normalizedAmount = formatMicrosToMoney(parseMoneyToMicros(input.amount));
    const clearingWallet = await this.ledgerRepo.ensureSystemWallet(
      "SYSTEM_CLEARING",
      sourceWallet.currency
    );

    const requestHash = hashPayload({
      action: "WITHDRAWAL",
      walletId,
      amount: normalizedAmount,
      beneficiaryId: input.beneficiaryId ?? null,
      description: input.description,
    });

    const result = await this.ledgerRepo.postBalancedTransaction({
      referenceCode: generateReferenceCode("WDR"),
      txType: "WITHDRAWAL",
      idempotencyKey,
      idempotencyScope: `WALLET_WITHDRAW:${walletId}`,
      requestHash,
      initiatedByUserId: actorUserId,
      description: input.description,
      metadata: {
        simulatedChannel: "SYNTHETIC_PAYOUT",
        beneficiaryId: input.beneficiaryId ?? null,
      },
      postings: [
        {
          walletId: sourceWallet.id,
          entryType: "DEBIT",
          amount: normalizedAmount,
          currency: sourceWallet.currency,
        },
        {
          walletId: clearingWallet.id,
          entryType: "CREDIT",
          amount: normalizedAmount,
          currency: sourceWallet.currency,
        },
      ],
      correlationId: meta.correlationId,
      actorRole,
    });

    const updatedSource = result.wallets.find((w) => w.id === sourceWallet.id) ?? sourceWallet;
    return {
      wallet: toWalletDTO(updatedSource),
      transaction: toLedgerTransactionDTO(result.transaction),
      replayed: result.replayed,
    };
  }

  async listWalletEntries(
    actorUserId: string,
    actorRole: UserRole,
    walletId: string,
    page: number,
    limit: number
  ): Promise<{ data: LedgerEntryDTO[]; pagination: PaginationMeta }> {
    const wallet = await this.ledgerRepo.findWalletById(walletId);
    if (!wallet) throw new NotFoundError("Wallet");
    if (wallet.ownerUserId !== actorUserId && !STAFF_READ_ROLES.includes(actorRole)) {
      throw new ForbiddenError("You are not authorized to view this wallet's ledger");
    }

    const { items, total } = await this.ledgerRepo.listWalletEntries({ walletId, page, limit });
    return {
      data: items.map(toLedgerEntryDTO),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }
}
