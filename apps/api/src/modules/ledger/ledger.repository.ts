import {
  BeneficiaryDTO,
  BeneficiaryStatus,
  CurrencyCode,
  LedgerEntryDTO,
  LedgerTransactionDTO,
  LedgerTxStatus,
  LedgerTxType,
  TrialBalanceRowDTO,
  WalletDTO,
  WalletStatus,
  WalletType,
} from "@fincore/shared-types";

export interface WalletRecord {
  id: string;
  ownerUserId: string | null;
  accountNumber: string;
  walletType: WalletType;
  currency: CurrencyCode;
  status: WalletStatus;
  cachedBalance: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface BeneficiaryRecord {
  id: string;
  ownerUserId: string;
  nickname: string;
  recipientName: string;
  accountIdentifier: string;
  routingCodeSim: string | null;
  currency: CurrencyCode;
  status: BeneficiaryStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface LedgerEntryRecord {
  id: string;
  transactionId: string;
  walletId: string;
  entryType: "DEBIT" | "CREDIT";
  amount: string;
  currency: CurrencyCode;
  balanceAfter: string;
  createdAt: Date;
}

export interface LedgerTransactionRecord {
  id: string;
  referenceCode: string;
  txType: LedgerTxType;
  status: LedgerTxStatus;
  idempotencyKey: string | null;
  initiatedByUserId: string | null;
  description: string;
  metadata: Record<string, unknown>;
  postedAt: Date | null;
  createdAt: Date;
  entries?: LedgerEntryRecord[];
}

export interface PostingInstruction {
  walletId: string;
  entryType: "DEBIT" | "CREDIT";
  amount: string;
  currency: CurrencyCode;
}

export interface PostBalancedTransactionInput {
  referenceCode: string;
  txType: LedgerTxType;
  idempotencyKey: string | null;
  idempotencyScope?: string;
  requestHash?: string;
  initiatedByUserId: string;
  description: string;
  metadata?: Record<string, unknown>;
  postings: PostingInstruction[];
  correlationId: string;
  actorRole: string;
}

export interface IdempotencyRecord {
  actorUserId: string;
  scope: string;
  idempotencyKey: string;
  requestHash: string;
  responseStatus: number;
  responseBody: unknown;
}

export interface LedgerRepository {
  createWallet(input: {
    ownerUserId: string | null;
    accountNumber: string;
    walletType: WalletType;
    currency: CurrencyCode;
  }): Promise<WalletRecord>;
  ensureSystemWallet(walletType: WalletType, currency: CurrencyCode): Promise<WalletRecord>;
  findWalletById(walletId: string): Promise<WalletRecord | null>;
  listWallets(params: {
    ownerUserId?: string;
    currency?: CurrencyCode;
    status?: WalletStatus;
    page: number;
    limit: number;
  }): Promise<{ items: WalletRecord[]; total: number }>;
  updateWalletStatus(walletId: string, status: WalletStatus): Promise<WalletRecord>;

  createBeneficiary(input: {
    ownerUserId: string;
    nickname: string;
    recipientName: string;
    accountIdentifier: string;
    routingCodeSim?: string | null;
    currency: CurrencyCode;
  }): Promise<BeneficiaryRecord>;
  findBeneficiaryById(beneficiaryId: string): Promise<BeneficiaryRecord | null>;
  listBeneficiaries(params: {
    ownerUserId: string;
    currency?: CurrencyCode;
    page: number;
    limit: number;
  }): Promise<{ items: BeneficiaryRecord[]; total: number }>;
  removeBeneficiary(beneficiaryId: string): Promise<BeneficiaryRecord>;

  findIdempotencyRecord(
    actorUserId: string,
    scope: string,
    idempotencyKey: string
  ): Promise<IdempotencyRecord | null>;

  postBalancedTransaction(input: PostBalancedTransactionInput): Promise<{
    transaction: LedgerTransactionRecord;
    entries: LedgerEntryRecord[];
    wallets: WalletRecord[];
    replayed: boolean;
  }>;

  getLedgerTransactionById(txId: string): Promise<LedgerTransactionRecord | null>;
  findLedgerTransactionByReference(referenceCode: string): Promise<LedgerTransactionRecord | null>;
  markTransactionReversed(txId: string): Promise<void>;
  listLedgerTransactions(params: {
    ownerUserId?: string;
    walletId?: string;
    txType?: LedgerTxType;
    page: number;
    limit: number;
  }): Promise<{ items: LedgerTransactionRecord[]; total: number }>;
  listWalletEntries(params: {
    walletId: string;
    page: number;
    limit: number;
  }): Promise<{ items: LedgerEntryRecord[]; total: number }>;
  listWalletEntriesInRange(params: {
    walletId: string;
    periodStart: Date;
    periodEnd: Date;
  }): Promise<{ openingBalance: string; entries: LedgerEntryRecord[] }>;
  getTrialBalance(): Promise<TrialBalanceRowDTO[]>;
}

export function toWalletDTO(w: WalletRecord): WalletDTO {
  return {
    id: w.id,
    ownerUserId: w.ownerUserId,
    accountNumber: w.accountNumber,
    walletType: w.walletType,
    currency: w.currency,
    status: w.status,
    balance: w.cachedBalance,
    version: w.version,
    createdAt: w.createdAt.toISOString(),
    updatedAt: w.updatedAt.toISOString(),
  };
}

export function toBeneficiaryDTO(b: BeneficiaryRecord): BeneficiaryDTO {
  return {
    id: b.id,
    ownerUserId: b.ownerUserId,
    nickname: b.nickname,
    recipientName: b.recipientName,
    accountIdentifier: b.accountIdentifier,
    routingCodeSim: b.routingCodeSim,
    currency: b.currency,
    status: b.status,
    createdAt: b.createdAt.toISOString(),
    updatedAt: b.updatedAt.toISOString(),
  };
}

export function toLedgerEntryDTO(e: LedgerEntryRecord): LedgerEntryDTO {
  return {
    id: e.id,
    transactionId: e.transactionId,
    walletId: e.walletId,
    entryType: e.entryType,
    amount: e.amount,
    currency: e.currency,
    balanceAfter: e.balanceAfter,
    createdAt: e.createdAt.toISOString(),
  };
}

export function toLedgerTransactionDTO(t: LedgerTransactionRecord): LedgerTransactionDTO {
  return {
    id: t.id,
    referenceCode: t.referenceCode,
    txType: t.txType,
    status: t.status,
    idempotencyKey: t.idempotencyKey,
    initiatedByUserId: t.initiatedByUserId,
    description: t.description,
    metadata: t.metadata,
    postedAt: t.postedAt ? t.postedAt.toISOString() : null,
    createdAt: t.createdAt.toISOString(),
    ...(t.entries ? { entries: t.entries.map(toLedgerEntryDTO) } : {}),
  };
}
