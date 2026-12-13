import crypto from "node:crypto";
import {
  CurrencyCode,
  DisputeStatus,
  PaymentIntentStatus,
  TransferStatus,
} from "@fincore/shared-types";
import { NotFoundError } from "../../core/errors";
import {
  DisputeRecord,
  OperationsRepository,
  PaymentIntentRecord,
  ReconciliationItemRecord,
  ReconciliationRunRecord,
  RefundReversalRecord,
  TransferRecord,
} from "./operations.repository";

export class InMemoryOperationsRepository implements OperationsRepository {
  private readonly transfers = new Map<string, TransferRecord>();
  private readonly paymentIntents = new Map<string, PaymentIntentRecord>();
  private readonly refunds: RefundReversalRecord[] = [];
  private readonly disputes = new Map<string, DisputeRecord>();
  private readonly reconRuns = new Map<string, ReconciliationRunRecord>();
  private readonly reconItems = new Map<string, ReconciliationItemRecord>();

  async createTransfer(input: {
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
  }): Promise<TransferRecord> {
    const now = new Date();
    const record: TransferRecord = {
      id: crypto.randomUUID(),
      senderWalletId: input.senderWalletId,
      receiverWalletId: input.receiverWalletId,
      beneficiaryId: input.beneficiaryId ?? null,
      amount: input.amount,
      currency: input.currency,
      status: input.status,
      ledgerTransactionId: input.ledgerTransactionId,
      idempotencyKey: input.idempotencyKey,
      initiatedByUserId: input.initiatedByUserId,
      failureReason: input.failureReason ?? null,
      createdAt: now,
      updatedAt: now,
    };
    this.transfers.set(record.id, structuredClone(record));
    return structuredClone(record);
  }

  async findTransferByLedgerTxId(ledgerTransactionId: string): Promise<TransferRecord | null> {
    for (const t of this.transfers.values()) {
      if (t.ledgerTransactionId === ledgerTransactionId) return structuredClone(t);
    }
    return null;
  }

  async findTransferByIdempotency(
    initiatedByUserId: string,
    idempotencyKey: string
  ): Promise<TransferRecord | null> {
    for (const t of this.transfers.values()) {
      if (t.initiatedByUserId === initiatedByUserId && t.idempotencyKey === idempotencyKey) {
        return structuredClone(t);
      }
    }
    return null;
  }

  async updateTransferStatus(transferId: string, status: TransferStatus): Promise<TransferRecord> {
    const t = this.transfers.get(transferId);
    if (!t) throw new NotFoundError("Transfer");
    t.status = status;
    t.updatedAt = new Date();
    return structuredClone(t);
  }

  async listTransfers(params: {
    userId?: string;
    walletIds?: string[];
    page: number;
    limit: number;
  }): Promise<{ items: TransferRecord[]; total: number }> {
    let items = Array.from(this.transfers.values());
    if (params.walletIds && params.walletIds.length > 0) {
      const set = new Set(params.walletIds);
      items = items.filter((t) => set.has(t.senderWalletId) || set.has(t.receiverWalletId));
    } else if (params.userId) {
      items = items.filter((t) => t.initiatedByUserId === params.userId);
    }
    items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const start = (params.page - 1) * params.limit;
    return {
      items: items.slice(start, start + params.limit).map((t) => structuredClone(t)),
      total: items.length,
    };
  }

  async createPaymentIntent(input: {
    merchantWalletId: string;
    customerWalletId?: string | null;
    amount: string;
    currency: CurrencyCode;
    captureMethod: "AUTOMATIC" | "MANUAL";
    idempotencyKey: string;
    description: string;
  }): Promise<PaymentIntentRecord> {
    const now = new Date();
    const record: PaymentIntentRecord = {
      id: crypto.randomUUID(),
      merchantWalletId: input.merchantWalletId,
      customerWalletId: input.customerWalletId ?? null,
      amount: input.amount,
      currency: input.currency,
      status: "CREATED",
      captureMethod: input.captureMethod,
      idempotencyKey: input.idempotencyKey,
      ledgerTransactionId: null,
      description: input.description,
      metadata: {},
      authorizedAt: null,
      capturedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.paymentIntents.set(record.id, structuredClone(record));
    return structuredClone(record);
  }

  async findPaymentIntentById(id: string): Promise<PaymentIntentRecord | null> {
    const pi = this.paymentIntents.get(id);
    return pi ? structuredClone(pi) : null;
  }

  async findPaymentIntentByLedgerTxId(
    ledgerTransactionId: string
  ): Promise<PaymentIntentRecord | null> {
    for (const pi of this.paymentIntents.values()) {
      if (pi.ledgerTransactionId === ledgerTransactionId) return structuredClone(pi);
    }
    return null;
  }

  async findPaymentIntentByIdempotency(
    merchantWalletId: string,
    idempotencyKey: string
  ): Promise<PaymentIntentRecord | null> {
    for (const pi of this.paymentIntents.values()) {
      if (pi.merchantWalletId === merchantWalletId && pi.idempotencyKey === idempotencyKey) {
        return structuredClone(pi);
      }
    }
    return null;
  }

  async updatePaymentIntent(
    id: string,
    patch: {
      customerWalletId?: string | null;
      status: PaymentIntentStatus;
      ledgerTransactionId?: string | null;
      authorizedAt?: Date | null;
      capturedAt?: Date | null;
    }
  ): Promise<PaymentIntentRecord> {
    const pi = this.paymentIntents.get(id);
    if (!pi) throw new NotFoundError("PaymentIntent");
    if (patch.customerWalletId !== undefined) pi.customerWalletId = patch.customerWalletId;
    pi.status = patch.status;
    if (patch.ledgerTransactionId !== undefined) pi.ledgerTransactionId = patch.ledgerTransactionId;
    if (patch.authorizedAt !== undefined) pi.authorizedAt = patch.authorizedAt;
    if (patch.capturedAt !== undefined) pi.capturedAt = patch.capturedAt;
    pi.updatedAt = new Date();
    return structuredClone(pi);
  }

  async listPaymentIntents(params: {
    walletIds?: string[];
    page: number;
    limit: number;
  }): Promise<{ items: PaymentIntentRecord[]; total: number }> {
    let items = Array.from(this.paymentIntents.values());
    if (params.walletIds && params.walletIds.length > 0) {
      const set = new Set(params.walletIds);
      items = items.filter(
        (pi) =>
          set.has(pi.merchantWalletId) ||
          (pi.customerWalletId !== null && set.has(pi.customerWalletId))
      );
    }
    items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const start = (params.page - 1) * params.limit;
    return {
      items: items.slice(start, start + params.limit).map((pi) => structuredClone(pi)),
      total: items.length,
    };
  }

  async createRefundReversal(input: {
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
  }): Promise<RefundReversalRecord> {
    const now = new Date();
    const record: RefundReversalRecord = {
      id: crypto.randomUUID(),
      kind: input.kind,
      originalTransactionId: input.originalTransactionId,
      originalPaymentIntentId: input.originalPaymentIntentId ?? null,
      reversalTransactionId: input.reversalTransactionId,
      amount: input.amount,
      currency: input.currency,
      reason: input.reason,
      status: input.status,
      initiatedByUserId: input.initiatedByUserId,
      approvedByUserId: input.approvedByUserId ?? null,
      createdAt: now,
      updatedAt: now,
    };
    this.refunds.push(structuredClone(record));
    return structuredClone(record);
  }

  async listRefundsForOriginalTx(originalTransactionId: string): Promise<RefundReversalRecord[]> {
    return this.refunds
      .filter((r) => r.originalTransactionId === originalTransactionId)
      .map((r) => structuredClone(r));
  }

  async createDispute(input: {
    transactionId: string;
    paymentIntentId?: string | null;
    openedByUserId: string;
    reasonCode: string;
    evidence: Record<string, unknown>;
  }): Promise<DisputeRecord> {
    const now = new Date();
    const record: DisputeRecord = {
      id: crypto.randomUUID(),
      transactionId: input.transactionId,
      paymentIntentId: input.paymentIntentId ?? null,
      openedByUserId: input.openedByUserId,
      assignedToUserId: null,
      reasonCode: input.reasonCode,
      evidence: input.evidence,
      status: "OPEN",
      resolutionNotes: null,
      createdAt: now,
      updatedAt: now,
    };
    this.disputes.set(record.id, structuredClone(record));
    return structuredClone(record);
  }

  async findDisputeById(id: string): Promise<DisputeRecord | null> {
    const d = this.disputes.get(id);
    return d ? structuredClone(d) : null;
  }

  async updateDispute(
    id: string,
    patch: {
      status: DisputeStatus;
      resolutionNotes?: string | null;
      assignedToUserId?: string | null;
    }
  ): Promise<DisputeRecord> {
    const d = this.disputes.get(id);
    if (!d) throw new NotFoundError("Dispute");
    d.status = patch.status;
    if (patch.resolutionNotes !== undefined) d.resolutionNotes = patch.resolutionNotes;
    if (patch.assignedToUserId !== undefined) d.assignedToUserId = patch.assignedToUserId;
    d.updatedAt = new Date();
    return structuredClone(d);
  }

  async listDisputes(params: {
    openedByUserId?: string;
    status?: DisputeStatus;
    page: number;
    limit: number;
  }): Promise<{ items: DisputeRecord[]; total: number }> {
    let items = Array.from(this.disputes.values());
    if (params.openedByUserId) {
      items = items.filter((d) => d.openedByUserId === params.openedByUserId);
    }
    if (params.status) {
      items = items.filter((d) => d.status === params.status);
    }
    items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const start = (params.page - 1) * params.limit;
    return {
      items: items.slice(start, start + params.limit).map((d) => structuredClone(d)),
      total: items.length,
    };
  }

  async createReconciliationRun(input: {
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
  }): Promise<ReconciliationRunRecord> {
    const now = new Date();
    const runId = crypto.randomUUID();
    const items: ReconciliationItemRecord[] = input.items.map((item) => {
      const rec: ReconciliationItemRecord = {
        id: crypto.randomUUID(),
        runId,
        ledgerTransactionId: item.ledgerTransactionId,
        externalReference: item.externalReference,
        ledgerAmount: item.ledgerAmount,
        externalAmount: item.externalAmount,
        discrepancyType: item.discrepancyType,
        status: item.status,
        notes: item.notes ?? null,
        createdAt: now,
      };
      this.reconItems.set(rec.id, structuredClone(rec));
      return rec;
    });

    const run: ReconciliationRunRecord = {
      id: runId,
      runDate: input.runDate,
      sourceName: input.sourceName,
      totalRecords: input.totalRecords,
      matchedCount: input.matchedCount,
      discrepancyCount: input.discrepancyCount,
      status: input.status,
      summary: input.summary,
      startedByUserId: input.startedByUserId,
      createdAt: now,
      completedAt: now,
      items,
    };
    this.reconRuns.set(runId, structuredClone(run));
    return structuredClone(run);
  }

  async findReconciliationRunById(runId: string): Promise<ReconciliationRunRecord | null> {
    const run = this.reconRuns.get(runId);
    if (!run) return null;
    const items = Array.from(this.reconItems.values()).filter((i) => i.runId === runId);
    return { ...structuredClone(run), items: structuredClone(items) };
  }

  async listReconciliationRuns(params: {
    page: number;
    limit: number;
  }): Promise<{ items: ReconciliationRunRecord[]; total: number }> {
    const items = Array.from(this.reconRuns.values()).sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime()
    );
    const start = (params.page - 1) * params.limit;
    return {
      items: items.slice(start, start + params.limit).map((r) => structuredClone(r)),
      total: items.length,
    };
  }

  async resolveReconciliationItem(
    itemId: string,
    status: "RESOLVED" | "UNRESOLVED",
    notes: string
  ): Promise<ReconciliationItemRecord> {
    const item = this.reconItems.get(itemId);
    if (!item) throw new NotFoundError("ReconciliationItem");
    item.status = status;
    item.notes = notes;
    return structuredClone(item);
  }
}
