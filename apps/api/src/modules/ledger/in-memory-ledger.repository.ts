import crypto from "node:crypto";
import {
  CurrencyCode,
  LedgerTxType,
  TrialBalanceRowDTO,
  WalletStatus,
  WalletType,
} from "@fincore/shared-types";
import { BusinessRuleError, ConflictError, NotFoundError } from "../../core/errors";
import { AuthRepository } from "../auth/auth.repository";
import {
  BeneficiaryRecord,
  IdempotencyRecord,
  LedgerEntryRecord,
  LedgerRepository,
  LedgerTransactionRecord,
  PostBalancedTransactionInput,
  WalletRecord,
} from "./ledger.repository";
import {
  formatMicrosToMoney,
  parseMoneyToMicros,
  parseSignedMoneyToMicros,
} from "./money";

/**
 * In-memory LedgerRepository used strictly for isolated unit/Supertest execution
 * when PostgreSQL is not provisioned. Mirrors exact bigint arithmetic, idempotency,
 * and double-entry invariants.
 */
export class InMemoryLedgerRepository implements LedgerRepository {
  private readonly wallets = new Map<string, WalletRecord>();
  private readonly beneficiaries = new Map<string, BeneficiaryRecord>();
  private readonly transactions = new Map<string, LedgerTransactionRecord>();
  private readonly entries: LedgerEntryRecord[] = [];
  private readonly idempotencyKeys = new Map<string, IdempotencyRecord>();

  constructor(private readonly auditRepo?: AuthRepository) {}

  async createWallet(input: {
    ownerUserId: string | null;
    accountNumber: string;
    walletType: WalletType;
    currency: CurrencyCode;
  }): Promise<WalletRecord> {
    const now = new Date();
    const record: WalletRecord = {
      id: crypto.randomUUID(),
      ownerUserId: input.ownerUserId,
      accountNumber: input.accountNumber,
      walletType: input.walletType,
      currency: input.currency,
      status: "ACTIVE",
      cachedBalance: "0.0000",
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    this.wallets.set(record.id, structuredClone(record));
    return structuredClone(record);
  }

  async ensureSystemWallet(walletType: WalletType, currency: CurrencyCode): Promise<WalletRecord> {
    for (const w of this.wallets.values()) {
      if (w.walletType === walletType && w.currency === currency && w.ownerUserId === null) {
        return structuredClone(w);
      }
    }
    const prefix = walletType.replace("SYSTEM_", "").slice(0, 3);
    return this.createWallet({
      ownerUserId: null,
      accountNumber: `SYS-${prefix}-${currency}-0001`,
      walletType,
      currency,
    });
  }

  async findWalletById(walletId: string): Promise<WalletRecord | null> {
    const w = this.wallets.get(walletId);
    return w ? structuredClone(w) : null;
  }

  async listWallets(params: {
    ownerUserId?: string;
    currency?: CurrencyCode;
    status?: WalletStatus;
    page: number;
    limit: number;
  }): Promise<{ items: WalletRecord[]; total: number }> {
    let items = Array.from(this.wallets.values());
    if (params.ownerUserId) items = items.filter((w) => w.ownerUserId === params.ownerUserId);
    if (params.currency) items = items.filter((w) => w.currency === params.currency);
    if (params.status) items = items.filter((w) => w.status === params.status);
    items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const start = (params.page - 1) * params.limit;
    return {
      items: items.slice(start, start + params.limit).map((w) => structuredClone(w)),
      total: items.length,
    };
  }

  async updateWalletStatus(walletId: string, status: WalletStatus): Promise<WalletRecord> {
    const w = this.wallets.get(walletId);
    if (!w) throw new NotFoundError("Wallet");
    w.status = status;
    w.version += 1;
    w.updatedAt = new Date();
    return structuredClone(w);
  }

  async createBeneficiary(input: {
    ownerUserId: string;
    nickname: string;
    recipientName: string;
    accountIdentifier: string;
    routingCodeSim?: string | null;
    currency: CurrencyCode;
  }): Promise<BeneficiaryRecord> {
    const now = new Date();
    const record: BeneficiaryRecord = {
      id: crypto.randomUUID(),
      ownerUserId: input.ownerUserId,
      nickname: input.nickname,
      recipientName: input.recipientName,
      accountIdentifier: input.accountIdentifier,
      routingCodeSim: input.routingCodeSim ?? null,
      currency: input.currency,
      status: "VERIFIED",
      createdAt: now,
      updatedAt: now,
    };
    this.beneficiaries.set(record.id, structuredClone(record));
    return structuredClone(record);
  }

  async findBeneficiaryById(beneficiaryId: string): Promise<BeneficiaryRecord | null> {
    const b = this.beneficiaries.get(beneficiaryId);
    return b ? structuredClone(b) : null;
  }

  async listBeneficiaries(params: {
    ownerUserId: string;
    currency?: CurrencyCode;
    page: number;
    limit: number;
  }): Promise<{ items: BeneficiaryRecord[]; total: number }> {
    let items = Array.from(this.beneficiaries.values()).filter(
      (b) => b.ownerUserId === params.ownerUserId && b.status !== "REMOVED"
    );
    if (params.currency) items = items.filter((b) => b.currency === params.currency);
    items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const start = (params.page - 1) * params.limit;
    return {
      items: items.slice(start, start + params.limit).map((b) => structuredClone(b)),
      total: items.length,
    };
  }

  async removeBeneficiary(beneficiaryId: string): Promise<BeneficiaryRecord> {
    const b = this.beneficiaries.get(beneficiaryId);
    if (!b) throw new NotFoundError("Beneficiary");
    b.status = "REMOVED";
    b.updatedAt = new Date();
    return structuredClone(b);
  }

  private idemMapKey(actorUserId: string, scope: string, key: string): string {
    return `${actorUserId}::${scope}::${key}`;
  }

  async findIdempotencyRecord(
    actorUserId: string,
    scope: string,
    idempotencyKey: string
  ): Promise<IdempotencyRecord | null> {
    return this.idempotencyKeys.get(this.idemMapKey(actorUserId, scope, idempotencyKey)) ?? null;
  }

  async postBalancedTransaction(input: PostBalancedTransactionInput): Promise<{
    transaction: LedgerTransactionRecord;
    entries: LedgerEntryRecord[];
    wallets: WalletRecord[];
    replayed: boolean;
  }> {
    if (input.postings.length < 2) {
      throw new BusinessRuleError(
        "UNBALANCED_LEDGER",
        "Double-entry transaction requires at least 2 postings"
      );
    }

    const totalsByCurrency = new Map<CurrencyCode, { debit: bigint; credit: bigint }>();
    for (const p of input.postings) {
      const micros = parseMoneyToMicros(p.amount);
      if (micros <= 0n) {
        throw new BusinessRuleError("INVALID_AMOUNT", "Posting amount must be greater than zero");
      }
      const acc = totalsByCurrency.get(p.currency) ?? { debit: 0n, credit: 0n };
      if (p.entryType === "DEBIT") acc.debit += micros;
      else acc.credit += micros;
      totalsByCurrency.set(p.currency, acc);
    }

    for (const [currency, totals] of totalsByCurrency.entries()) {
      if (totals.debit !== totals.credit || totals.debit === 0n) {
        throw new BusinessRuleError(
          "UNBALANCED_LEDGER",
          `Unbalanced postings for ${currency}: debits=${formatMicrosToMoney(totals.debit)}, credits=${formatMicrosToMoney(totals.credit)}`
        );
      }
    }

    if (input.idempotencyKey && input.idempotencyScope && input.requestHash) {
      const existing = this.idempotencyKeys.get(
        this.idemMapKey(input.initiatedByUserId, input.idempotencyScope, input.idempotencyKey)
      );
      if (existing) {
        if (existing.requestHash !== input.requestHash) {
          throw new ConflictError(
            "Idempotency key already used with different request parameters",
            "IDEMPOTENCY_CONFLICT"
          );
        }
        const txId = (existing.responseBody as { transactionId?: string })?.transactionId;
        if (txId) {
          const tx = await this.getLedgerTransactionById(txId);
          if (tx) {
            const wallets: WalletRecord[] = [];
            for (const wid of new Set(input.postings.map((p) => p.walletId))) {
              const w = this.wallets.get(wid);
              if (w) wallets.push(structuredClone(w));
            }
            return {
              transaction: tx,
              entries: tx.entries ?? [],
              wallets,
              replayed: true,
            };
          }
        }
      }
    }

    const uniqueWalletIds = Array.from(new Set(input.postings.map((p) => p.walletId))).sort();
    const balanceMicros = new Map<string, bigint>();
    for (const walletId of uniqueWalletIds) {
      const w = this.wallets.get(walletId);
      if (!w) throw new NotFoundError("Wallet");
      balanceMicros.set(walletId, parseSignedMoneyToMicros(w.cachedBalance));
    }

    const stagedEntries: LedgerEntryRecord[] = [];
    const now = new Date();
    const txId = crypto.randomUUID();

    for (const posting of input.postings) {
      const wallet = this.wallets.get(posting.walletId)!;
      if (wallet.status !== "ACTIVE") {
        throw new BusinessRuleError(
          "WALLET_NOT_ACTIVE",
          `Wallet ${wallet.accountNumber} is ${wallet.status}`
        );
      }
      if (wallet.currency !== posting.currency) {
        throw new BusinessRuleError(
          "CURRENCY_MISMATCH",
          `Wallet currency ${wallet.currency} does not match ${posting.currency}`
        );
      }

      const cur = balanceMicros.get(wallet.id)!;
      const delta = parseMoneyToMicros(posting.amount);
      const next = posting.entryType === "CREDIT" ? cur + delta : cur - delta;
      if (wallet.walletType === "CUSTOMER" && next < 0n) {
        throw new BusinessRuleError(
          "INSUFFICIENT_FUNDS",
          `Insufficient balance in wallet ${wallet.accountNumber}`
        );
      }
      balanceMicros.set(wallet.id, next);

      stagedEntries.push({
        id: crypto.randomUUID(),
        transactionId: txId,
        walletId: wallet.id,
        entryType: posting.entryType,
        amount: formatMicrosToMoney(delta),
        currency: posting.currency,
        balanceAfter: formatMicrosToMoney(next),
        createdAt: now,
      });
    }

    // Commit staged mutations atomically
    const updatedWallets: WalletRecord[] = [];
    for (const walletId of uniqueWalletIds) {
      const w = this.wallets.get(walletId)!;
      w.cachedBalance = formatMicrosToMoney(balanceMicros.get(walletId)!);
      w.version += 1;
      w.updatedAt = now;
      updatedWallets.push(structuredClone(w));
    }

    const txRecord: LedgerTransactionRecord = {
      id: txId,
      referenceCode: input.referenceCode,
      txType: input.txType,
      status: "POSTED",
      idempotencyKey: input.idempotencyKey,
      initiatedByUserId: input.initiatedByUserId,
      description: input.description,
      metadata: input.metadata ?? {},
      postedAt: now,
      createdAt: now,
    };
    this.transactions.set(txId, txRecord);
    this.entries.push(...stagedEntries);

    if (this.auditRepo) {
      await this.auditRepo.insertAuditLog({
        correlationId: input.correlationId,
        actorUserId: input.initiatedByUserId,
        actorRole: input.actorRole as never,
        action: `LEDGER_${input.txType}_POSTED`,
        resourceType: "LEDGER_TRANSACTION",
        resourceId: txId,
        afterState: { referenceCode: txRecord.referenceCode, postings: input.postings },
      });
    }

    if (input.idempotencyKey && input.idempotencyScope && input.requestHash) {
      this.idempotencyKeys.set(
        this.idemMapKey(input.initiatedByUserId, input.idempotencyScope, input.idempotencyKey),
        {
          actorUserId: input.initiatedByUserId,
          scope: input.idempotencyScope,
          idempotencyKey: input.idempotencyKey,
          requestHash: input.requestHash,
          responseStatus: 201,
          responseBody: { transactionId: txId },
        }
      );
    }

    return {
      transaction: { ...structuredClone(txRecord), entries: structuredClone(stagedEntries) },
      entries: structuredClone(stagedEntries),
      wallets: updatedWallets,
      replayed: false,
    };
  }

  async getLedgerTransactionById(txId: string): Promise<LedgerTransactionRecord | null> {
    const tx = this.transactions.get(txId);
    if (!tx) return null;
    const entries = this.entries.filter((e) => e.transactionId === txId);
    return { ...structuredClone(tx), entries: structuredClone(entries) };
  }

  async findLedgerTransactionByReference(
    referenceCode: string
  ): Promise<LedgerTransactionRecord | null> {
    for (const tx of this.transactions.values()) {
      if (tx.referenceCode === referenceCode) {
        const entries = this.entries.filter((e) => e.transactionId === tx.id);
        return { ...structuredClone(tx), entries: structuredClone(entries) };
      }
    }
    return null;
  }

  async markTransactionReversed(txId: string): Promise<void> {
    const tx = this.transactions.get(txId);
    if (tx) tx.status = "REVERSED";
  }

  async listLedgerTransactions(params: {
    ownerUserId?: string;
    walletId?: string;
    txType?: LedgerTxType;
    page: number;
    limit: number;
  }): Promise<{ items: LedgerTransactionRecord[]; total: number }> {
    let items = Array.from(this.transactions.values());
    if (params.ownerUserId) {
      const ownerWalletIds = new Set(
        Array.from(this.wallets.values())
          .filter((w) => w.ownerUserId === params.ownerUserId)
          .map((w) => w.id)
      );
      items = items.filter((tx) =>
        this.entries.some((e) => e.transactionId === tx.id && ownerWalletIds.has(e.walletId))
      );
    }
    if (params.walletId) {
      items = items.filter((tx) =>
        this.entries.some((e) => e.transactionId === tx.id && e.walletId === params.walletId)
      );
    }
    if (params.txType) {
      items = items.filter((tx) => tx.txType === params.txType);
    }
    items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const start = (params.page - 1) * params.limit;
    const slice = items.slice(start, start + params.limit).map((tx) => ({
      ...structuredClone(tx),
      entries: structuredClone(this.entries.filter((e) => e.transactionId === tx.id)),
    }));
    return { items: slice, total: items.length };
  }

  async listWalletEntries(params: {
    walletId: string;
    page: number;
    limit: number;
  }): Promise<{ items: LedgerEntryRecord[]; total: number }> {
    const filtered = this.entries
      .filter((e) => e.walletId === params.walletId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const start = (params.page - 1) * params.limit;
    return {
      items: filtered.slice(start, start + params.limit).map((e) => structuredClone(e)),
      total: filtered.length,
    };
  }

  async listWalletEntriesInRange(params: {
    walletId: string;
    periodStart: Date;
    periodEnd: Date;
  }): Promise<{ openingBalance: string; entries: LedgerEntryRecord[] }> {
    let openingMicros = 0n;
    const inRange: LedgerEntryRecord[] = [];
    const startMs = params.periodStart.getTime();
    const endMs = params.periodEnd.getTime();

    for (const e of this.entries) {
      if (e.walletId !== params.walletId) continue;
      const t = e.createdAt.getTime();
      if (t < startMs) {
        const amt = parseMoneyToMicros(e.amount);
        openingMicros += e.entryType === "CREDIT" ? amt : -amt;
      } else if (t <= endMs) {
        inRange.push(structuredClone(e));
      }
    }

    inRange.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    return {
      openingBalance: formatMicrosToMoney(openingMicros),
      entries: inRange,
    };
  }

  async getTrialBalance(): Promise<TrialBalanceRowDTO[]> {
    const map = new Map<CurrencyCode, { debit: bigint; credit: bigint }>();
    for (const e of this.entries) {
      const acc = map.get(e.currency) ?? { debit: 0n, credit: 0n };
      const amt = parseMoneyToMicros(e.amount);
      if (e.entryType === "DEBIT") acc.debit += amt;
      else acc.credit += amt;
      map.set(e.currency, acc);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([currency, sums]) => ({
        currency,
        totalDebits: formatMicrosToMoney(sums.debit),
        totalCredits: formatMicrosToMoney(sums.credit),
        balanced: sums.debit === sums.credit,
      }));
  }
}
