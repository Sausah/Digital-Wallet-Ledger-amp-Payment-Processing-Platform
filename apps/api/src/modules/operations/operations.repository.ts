import {
  CurrencyCode,
  DisputeDTO,
  DisputeStatus,
  PaymentIntentDTO,
  PaymentIntentStatus,
  ReconciliationItemDTO,
  ReconciliationRunDTO,
  RefundReversalDTO,
  TransferDTO,
  TransferStatus,
} from "@fincore/shared-types";

export interface TransferRecord {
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
  createdAt: Date;
  updatedAt: Date;
}

export interface PaymentIntentRecord {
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
  metadata: Record<string, unknown>;
  authorizedAt: Date | null;
  capturedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface RefundReversalRecord {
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
  createdAt: Date;
  updatedAt: Date;
}

export interface DisputeRecord {
  id: string;
  transactionId: string;
  paymentIntentId: string | null;
  openedByUserId: string;
  assignedToUserId: string | null;
  reasonCode: string;
  evidence: Record<string, unknown>;
  status: DisputeStatus;
  resolutionNotes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ReconciliationItemRecord {
  id: string;
  runId: string;
  ledgerTransactionId: string | null;
  externalReference: string | null;
  ledgerAmount: string | null;
  externalAmount: string | null;
  discrepancyType: "NONE" | "AMOUNT_MISMATCH" | "MISSING_EXTERNAL" | "MISSING_LEDGER";
  status: "MATCHED" | "UNRESOLVED" | "RESOLVED";
  notes: string | null;
  createdAt: Date;
}

export interface ReconciliationRunRecord {
  id: string;
  runDate: string;
  sourceName: string;
  totalRecords: number;
  matchedCount: number;
  discrepancyCount: number;
  status: "RUNNING" | "COMPLETED" | "FAILED";
  summary: Record<string, unknown>;
  startedByUserId: string | null;
  createdAt: Date;
  completedAt: Date | null;
  items?: ReconciliationItemRecord[];
}

export interface OperationsRepository {
  createTransfer(input: {
    senderWalletId: string;
    receiverWalletId: string;
    beneficiaryId?: string | null;
    amount: string;
    currency: CurrencyCode;
    status: TransferStatus;
    ledgerTransactionId: string | null;
    idempotencyKey: string;
    initiatedByUserId: string;
    failureReason?: string | null;
  }): Promise<TransferRecord>;
  findTransferByLedgerTxId(ledgerTransactionId: string): Promise<TransferRecord | null>;
  findTransferByIdempotency(
    initiatedByUserId: string,
    idempotencyKey: string
  ): Promise<TransferRecord | null>;
  updateTransferStatus(transferId: string, status: TransferStatus): Promise<TransferRecord>;
  listTransfers(params: {
    userId?: string;
    walletIds?: string[];
    page: number;
    limit: number;
  }): Promise<{ items: TransferRecord[]; total: number }>;

  createPaymentIntent(input: {
    merchantWalletId: string;
    customerWalletId?: string | null;
    amount: string;
    currency: CurrencyCode;
    captureMethod: "AUTOMATIC" | "MANUAL";
    idempotencyKey: string;
    description: string;
  }): Promise<PaymentIntentRecord>;
  findPaymentIntentById(id: string): Promise<PaymentIntentRecord | null>;
  findPaymentIntentByLedgerTxId(ledgerTransactionId: string): Promise<PaymentIntentRecord | null>;
  findPaymentIntentByIdempotency(
    merchantWalletId: string,
    idempotencyKey: string
  ): Promise<PaymentIntentRecord | null>;
  updatePaymentIntent(
    id: string,
    patch: {
      customerWalletId?: string | null;
      status: PaymentIntentStatus;
      ledgerTransactionId?: string | null;
      authorizedAt?: Date | null;
      capturedAt?: Date | null;
    }
  ): Promise<PaymentIntentRecord>;
  listPaymentIntents(params: {
    walletIds?: string[];
    page: number;
    limit: number;
  }): Promise<{ items: PaymentIntentRecord[]; total: number }>;

  createRefundReversal(input: {
    kind: "REFUND" | "REVERSAL";
    originalTransactionId: string;
    originalPaymentIntentId?: string | null;
    reversalTransactionId: string | null;
    amount: string;
    currency: CurrencyCode;
    reason: string;
    status: "PENDING" | "COMPLETED" | "REJECTED";
    initiatedByUserId: string;
    approvedByUserId?: string | null;
  }): Promise<RefundReversalRecord>;
  listRefundsForOriginalTx(originalTransactionId: string): Promise<RefundReversalRecord[]>;

  createDispute(input: {
    transactionId: string;
    paymentIntentId?: string | null;
    openedByUserId: string;
    reasonCode: string;
    evidence: Record<string, unknown>;
  }): Promise<DisputeRecord>;
  findDisputeById(id: string): Promise<DisputeRecord | null>;
  updateDispute(
    id: string,
    patch: {
      status: DisputeStatus;
      resolutionNotes?: string | null;
      assignedToUserId?: string | null;
    }
  ): Promise<DisputeRecord>;
  listDisputes(params: {
    openedByUserId?: string;
    status?: DisputeStatus;
    page: number;
    limit: number;
  }): Promise<{ items: DisputeRecord[]; total: number }>;

  createReconciliationRun(input: {
    runDate: string;
    sourceName: string;
    totalRecords: number;
    matchedCount: number;
    discrepancyCount: number;
    status: "RUNNING" | "COMPLETED" | "FAILED";
    summary: Record<string, unknown>;
    startedByUserId: string;
    items: Array<{
      ledgerTransactionId: string | null;
      externalReference: string | null;
      ledgerAmount: string | null;
      externalAmount: string | null;
      discrepancyType: "NONE" | "AMOUNT_MISMATCH" | "MISSING_EXTERNAL" | "MISSING_LEDGER";
      status: "MATCHED" | "UNRESOLVED" | "RESOLVED";
      notes?: string | null;
    }>;
  }): Promise<ReconciliationRunRecord>;
  findReconciliationRunById(runId: string): Promise<ReconciliationRunRecord | null>;
  listReconciliationRuns(params: {
    page: number;
    limit: number;
  }): Promise<{ items: ReconciliationRunRecord[]; total: number }>;
  resolveReconciliationItem(
    itemId: string,
    status: "RESOLVED" | "UNRESOLVED",
    notes: string
  ): Promise<ReconciliationItemRecord>;
}

export function toTransferDTO(r: TransferRecord): TransferDTO {
  return {
    id: r.id,
    senderWalletId: r.senderWalletId,
    receiverWalletId: r.receiverWalletId,
    beneficiaryId: r.beneficiaryId,
    amount: r.amount,
    currency: r.currency,
    status: r.status,
    ledgerTransactionId: r.ledgerTransactionId,
    idempotencyKey: r.idempotencyKey,
    initiatedByUserId: r.initiatedByUserId,
    failureReason: r.failureReason,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export function toPaymentIntentDTO(r: PaymentIntentRecord): PaymentIntentDTO {
  return {
    id: r.id,
    merchantWalletId: r.merchantWalletId,
    customerWalletId: r.customerWalletId,
    amount: r.amount,
    currency: r.currency,
    status: r.status,
    captureMethod: r.captureMethod,
    idempotencyKey: r.idempotencyKey,
    ledgerTransactionId: r.ledgerTransactionId,
    description: r.description,
    authorizedAt: r.authorizedAt ? r.authorizedAt.toISOString() : null,
    capturedAt: r.capturedAt ? r.capturedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export function toRefundReversalDTO(r: RefundReversalRecord): RefundReversalDTO {
  return {
    id: r.id,
    kind: r.kind,
    originalTransactionId: r.originalTransactionId,
    originalPaymentIntentId: r.originalPaymentIntentId,
    reversalTransactionId: r.reversalTransactionId,
    amount: r.amount,
    currency: r.currency,
    reason: r.reason,
    status: r.status,
    initiatedByUserId: r.initiatedByUserId,
    approvedByUserId: r.approvedByUserId,
    createdAt: r.createdAt.toISOString(),
  };
}

export function toDisputeDTO(r: DisputeRecord): DisputeDTO {
  return {
    id: r.id,
    transactionId: r.transactionId,
    paymentIntentId: r.paymentIntentId,
    openedByUserId: r.openedByUserId,
    assignedToUserId: r.assignedToUserId,
    reasonCode: r.reasonCode,
    evidence: r.evidence,
    status: r.status,
    resolutionNotes: r.resolutionNotes,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export function toReconciliationItemDTO(r: ReconciliationItemRecord): ReconciliationItemDTO {
  return {
    id: r.id,
    runId: r.runId,
    ledgerTransactionId: r.ledgerTransactionId,
    externalReference: r.externalReference,
    ledgerAmount: r.ledgerAmount,
    externalAmount: r.externalAmount,
    discrepancyType: r.discrepancyType,
    status: r.status,
    notes: r.notes,
    createdAt: r.createdAt.toISOString(),
  };
}

export function toReconciliationRunDTO(r: ReconciliationRunRecord): ReconciliationRunDTO {
  return {
    id: r.id,
    runDate: r.runDate,
    sourceName: r.sourceName,
    totalRecords: r.totalRecords,
    matchedCount: r.matchedCount,
    discrepancyCount: r.discrepancyCount,
    status: r.status,
    startedByUserId: r.startedByUserId,
    createdAt: r.createdAt.toISOString(),
    completedAt: r.completedAt ? r.completedAt.toISOString() : null,
    ...(r.items ? { items: r.items.map(toReconciliationItemDTO) } : {}),
  };
}
