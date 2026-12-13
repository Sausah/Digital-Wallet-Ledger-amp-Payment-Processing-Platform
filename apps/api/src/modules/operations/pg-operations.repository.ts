import {
  CurrencyCode,
  DisputeStatus,
  PaymentIntentStatus,
  TransferStatus,
} from "@fincore/shared-types";
import { DbProvider } from "../../core/db";
import { NotFoundError } from "../../core/errors";
import { formatMicrosToMoney, parseMoneyToMicros } from "../ledger/money";
import {
  DisputeRecord,
  OperationsRepository,
  PaymentIntentRecord,
  ReconciliationItemRecord,
  ReconciliationRunRecord,
  RefundReversalRecord,
  TransferRecord,
} from "./operations.repository";

interface TransferRow {
  id: string;
  sender_wallet_id: string;
  receiver_wallet_id: string;
  beneficiary_id: string | null;
  amount: string;
  currency: CurrencyCode;
  status: TransferStatus;
  ledger_transaction_id: string | null;
  idempotency_key: string;
  initiated_by_user_id: string;
  failure_reason: string | null;
  created_at: Date;
  updated_at: Date;
}

interface PaymentIntentRow {
  id: string;
  merchant_wallet_id: string;
  customer_wallet_id: string | null;
  amount: string;
  currency: CurrencyCode;
  status: PaymentIntentStatus;
  capture_method: "AUTOMATIC" | "MANUAL";
  idempotency_key: string;
  ledger_transaction_id: string | null;
  description: string;
  metadata_json: Record<string, unknown>;
  authorized_at: Date | null;
  captured_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

interface RefundRow {
  id: string;
  kind: "REFUND" | "REVERSAL";
  original_transaction_id: string;
  original_payment_intent_id: string | null;
  reversal_transaction_id: string | null;
  amount: string;
  currency: CurrencyCode;
  reason: string;
  status: "PENDING" | "COMPLETED" | "REJECTED";
  initiated_by_user_id: string;
  approved_by_user_id: string | null;
  created_at: Date;
  updated_at: Date;
}

interface DisputeRow {
  id: string;
  transaction_id: string;
  payment_intent_id: string | null;
  opened_by_user_id: string;
  assigned_to_user_id: string | null;
  reason_code: string;
  evidence_json: Record<string, unknown>;
  status: DisputeStatus;
  resolution_notes: string | null;
  created_at: Date;
  updated_at: Date;
}

interface ReconRunRow {
  id: string;
  run_date: Date | string;
  source_name: string;
  total_records: number;
  matched_count: number;
  discrepancy_count: number;
  status: "RUNNING" | "COMPLETED" | "FAILED";
  summary_json: Record<string, unknown>;
  started_by_user_id: string | null;
  created_at: Date;
  completed_at: Date | null;
}

interface ReconItemRow {
  id: string;
  run_id: string;
  ledger_transaction_id: string | null;
  external_reference: string | null;
  ledger_amount: string | null;
  external_amount: string | null;
  discrepancy_type: "NONE" | "AMOUNT_MISMATCH" | "MISSING_EXTERNAL" | "MISSING_LEDGER";
  status: "MATCHED" | "UNRESOLVED" | "RESOLVED";
  notes: string | null;
  created_at: Date;
}

const mapTransfer = (r: TransferRow): TransferRecord => ({
  id: r.id,
  senderWalletId: r.sender_wallet_id,
  receiverWalletId: r.receiver_wallet_id,
  beneficiaryId: r.beneficiary_id,
  amount: formatMicrosToMoney(parseMoneyToMicros(String(r.amount))),
  currency: r.currency,
  status: r.status,
  ledgerTransactionId: r.ledger_transaction_id,
  idempotencyKey: r.idempotency_key,
  initiatedByUserId: r.initiated_by_user_id,
  failureReason: r.failure_reason,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const mapPaymentIntent = (r: PaymentIntentRow): PaymentIntentRecord => ({
  id: r.id,
  merchantWalletId: r.merchant_wallet_id,
  customerWalletId: r.customer_wallet_id,
  amount: formatMicrosToMoney(parseMoneyToMicros(String(r.amount))),
  currency: r.currency,
  status: r.status,
  captureMethod: r.capture_method,
  idempotencyKey: r.idempotency_key,
  ledgerTransactionId: r.ledger_transaction_id,
  description: r.description,
  metadata: r.metadata_json ?? {},
  authorizedAt: r.authorized_at,
  capturedAt: r.captured_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const mapRefund = (r: RefundRow): RefundReversalRecord => ({
  id: r.id,
  kind: r.kind,
  originalTransactionId: r.original_transaction_id,
  originalPaymentIntentId: r.original_payment_intent_id,
  reversalTransactionId: r.reversal_transaction_id,
  amount: formatMicrosToMoney(parseMoneyToMicros(String(r.amount))),
  currency: r.currency,
  reason: r.reason,
  status: r.status,
  initiatedByUserId: r.initiated_by_user_id,
  approvedByUserId: r.approved_by_user_id,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const mapDispute = (r: DisputeRow): DisputeRecord => ({
  id: r.id,
  transactionId: r.transaction_id,
  paymentIntentId: r.payment_intent_id,
  openedByUserId: r.opened_by_user_id,
  assignedToUserId: r.assigned_to_user_id,
  reasonCode: r.reason_code,
  evidence: r.evidence_json ?? {},
  status: r.status,
  resolutionNotes: r.resolution_notes,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const mapReconItem = (r: ReconItemRow): ReconciliationItemRecord => ({
  id: r.id,
  runId: r.run_id,
  ledgerTransactionId: r.ledger_transaction_id,
  externalReference: r.external_reference,
  ledgerAmount: r.ledger_amount ? formatMicrosToMoney(parseMoneyToMicros(String(r.ledger_amount))) : null,
  externalAmount: r.external_amount
    ? formatMicrosToMoney(parseMoneyToMicros(String(r.external_amount)))
    : null,
  discrepancyType: r.discrepancy_type,
  status: r.status,
  notes: r.notes,
  createdAt: r.created_at,
});

const mapReconRun = (r: ReconRunRow, items?: ReconciliationItemRecord[]): ReconciliationRunRecord => ({
  id: r.id,
  runDate: r.run_date instanceof Date ? r.run_date.toISOString().slice(0, 10) : String(r.run_date),
  sourceName: r.source_name,
  totalRecords: r.total_records,
  matchedCount: r.matched_count,
  discrepancyCount: r.discrepancy_count,
  status: r.status,
  summary: r.summary_json ?? {},
  startedByUserId: r.started_by_user_id,
  createdAt: r.created_at,
  completedAt: r.completed_at,
  ...(items ? { items } : {}),
});

export class PgOperationsRepository implements OperationsRepository {
  constructor(private readonly db: DbProvider) {}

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
    const res = await this.db.query<TransferRow>(
      `INSERT INTO transfers (
         sender_wallet_id, receiver_wallet_id, beneficiary_id, amount, currency,
         status, ledger_transaction_id, idempotency_key, initiated_by_user_id, failure_reason
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING *`,
      [
        input.senderWalletId,
        input.receiverWalletId,
        input.beneficiaryId ?? null,
        input.amount,
        input.currency,
        input.status,
        input.ledgerTransactionId,
        input.idempotencyKey,
        input.initiatedByUserId,
        input.failureReason ?? null,
      ]
    );
    return mapTransfer(res.rows[0]!);
  }

  async findTransferByLedgerTxId(ledgerTransactionId: string): Promise<TransferRecord | null> {
    const res = await this.db.query<TransferRow>(
      `SELECT * FROM transfers WHERE ledger_transaction_id = $1`,
      [ledgerTransactionId]
    );
    return res.rows[0] ? mapTransfer(res.rows[0]) : null;
  }

  async findTransferByIdempotency(
    initiatedByUserId: string,
    idempotencyKey: string
  ): Promise<TransferRecord | null> {
    const res = await this.db.query<TransferRow>(
      `SELECT * FROM transfers WHERE initiated_by_user_id = $1 AND idempotency_key = $2`,
      [initiatedByUserId, idempotencyKey]
    );
    return res.rows[0] ? mapTransfer(res.rows[0]) : null;
  }

  async updateTransferStatus(transferId: string, status: TransferStatus): Promise<TransferRecord> {
    const res = await this.db.query<TransferRow>(
      `UPDATE transfers SET status = $2, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [transferId, status]
    );
    if (!res.rows[0]) throw new NotFoundError("Transfer");
    return mapTransfer(res.rows[0]);
  }

  async listTransfers(params: {
    userId?: string;
    walletIds?: string[];
    page: number;
    limit: number;
  }): Promise<{ items: TransferRecord[]; total: number }> {
    const conds: string[] = [];
    const values: unknown[] = [];

    if (params.walletIds && params.walletIds.length > 0) {
      values.push(params.walletIds);
      conds.push(`(sender_wallet_id = ANY($${values.length}::uuid[]) OR receiver_wallet_id = ANY($${values.length}::uuid[]))`);
    } else if (params.userId) {
      values.push(params.userId);
      conds.push(`initiated_by_user_id = $${values.length}`);
    }

    const where = conds.length > 0 ? `WHERE ${conds.join(" AND ")}` : "";
    const countRes = await this.db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM transfers ${where}`,
      values
    );

    const offset = (params.page - 1) * params.limit;
    values.push(params.limit, offset);
    const rows = await this.db.query<TransferRow>(
      `SELECT * FROM transfers ${where} ORDER BY created_at DESC LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );
    return {
      items: rows.rows.map(mapTransfer),
      total: Number(countRes.rows[0]?.count ?? 0),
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
    const res = await this.db.query<PaymentIntentRow>(
      `INSERT INTO payment_intents (
         merchant_wallet_id, customer_wallet_id, amount, currency,
         status, capture_method, idempotency_key, description
       )
       VALUES ($1, $2, $3, $4, 'CREATED', $5, $6, $7)
       RETURNING *`,
      [
        input.merchantWalletId,
        input.customerWalletId ?? null,
        input.amount,
        input.currency,
        input.captureMethod,
        input.idempotencyKey,
        input.description,
      ]
    );
    return mapPaymentIntent(res.rows[0]!);
  }

  async findPaymentIntentById(id: string): Promise<PaymentIntentRecord | null> {
    const res = await this.db.query<PaymentIntentRow>(
      `SELECT * FROM payment_intents WHERE id = $1`,
      [id]
    );
    return res.rows[0] ? mapPaymentIntent(res.rows[0]) : null;
  }

  async findPaymentIntentByLedgerTxId(
    ledgerTransactionId: string
  ): Promise<PaymentIntentRecord | null> {
    const res = await this.db.query<PaymentIntentRow>(
      `SELECT * FROM payment_intents WHERE ledger_transaction_id = $1`,
      [ledgerTransactionId]
    );
    return res.rows[0] ? mapPaymentIntent(res.rows[0]) : null;
  }

  async findPaymentIntentByIdempotency(
    merchantWalletId: string,
    idempotencyKey: string
  ): Promise<PaymentIntentRecord | null> {
    const res = await this.db.query<PaymentIntentRow>(
      `SELECT * FROM payment_intents WHERE merchant_wallet_id = $1 AND idempotency_key = $2`,
      [merchantWalletId, idempotencyKey]
    );
    return res.rows[0] ? mapPaymentIntent(res.rows[0]) : null;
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
    const res = await this.db.query<PaymentIntentRow>(
      `UPDATE payment_intents
       SET customer_wallet_id = COALESCE($2, customer_wallet_id),
           status = $3,
           ledger_transaction_id = COALESCE($4, ledger_transaction_id),
           authorized_at = COALESCE($5, authorized_at),
           captured_at = COALESCE($6, captured_at),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [
        id,
        patch.customerWalletId ?? null,
        patch.status,
        patch.ledgerTransactionId ?? null,
        patch.authorizedAt ?? null,
        patch.capturedAt ?? null,
      ]
    );
    if (!res.rows[0]) throw new NotFoundError("PaymentIntent");
    return mapPaymentIntent(res.rows[0]);
  }

  async listPaymentIntents(params: {
    walletIds?: string[];
    page: number;
    limit: number;
  }): Promise<{ items: PaymentIntentRecord[]; total: number }> {
    const conds: string[] = [];
    const values: unknown[] = [];

    if (params.walletIds && params.walletIds.length > 0) {
      values.push(params.walletIds);
      conds.push(`(merchant_wallet_id = ANY($${values.length}::uuid[]) OR customer_wallet_id = ANY($${values.length}::uuid[]))`);
    }

    const where = conds.length > 0 ? `WHERE ${conds.join(" AND ")}` : "";
    const countRes = await this.db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM payment_intents ${where}`,
      values
    );

    const offset = (params.page - 1) * params.limit;
    values.push(params.limit, offset);
    const rows = await this.db.query<PaymentIntentRow>(
      `SELECT * FROM payment_intents ${where} ORDER BY created_at DESC LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );
    return {
      items: rows.rows.map(mapPaymentIntent),
      total: Number(countRes.rows[0]?.count ?? 0),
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
    const res = await this.db.query<RefundRow>(
      `INSERT INTO refunds_reversals (
         kind, original_transaction_id, original_payment_intent_id,
         reversal_transaction_id, amount, currency, reason, status,
         initiated_by_user_id, approved_by_user_id
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING *`,
      [
        input.kind,
        input.originalTransactionId,
        input.originalPaymentIntentId ?? null,
        input.reversalTransactionId,
        input.amount,
        input.currency,
        input.reason,
        input.status,
        input.initiatedByUserId,
        input.approvedByUserId ?? null,
      ]
    );
    return mapRefund(res.rows[0]!);
  }

  async listRefundsForOriginalTx(originalTransactionId: string): Promise<RefundReversalRecord[]> {
    const res = await this.db.query<RefundRow>(
      `SELECT * FROM refunds_reversals WHERE original_transaction_id = $1 ORDER BY created_at ASC`,
      [originalTransactionId]
    );
    return res.rows.map(mapRefund);
  }

  async createDispute(input: {
    transactionId: string;
    paymentIntentId?: string | null;
    openedByUserId: string;
    reasonCode: string;
    evidence: Record<string, unknown>;
  }): Promise<DisputeRecord> {
    const res = await this.db.query<DisputeRow>(
      `INSERT INTO disputes (transaction_id, payment_intent_id, opened_by_user_id, reason_code, evidence_json)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       RETURNING *`,
      [
        input.transactionId,
        input.paymentIntentId ?? null,
        input.openedByUserId,
        input.reasonCode,
        JSON.stringify(input.evidence ?? {}),
      ]
    );
    return mapDispute(res.rows[0]!);
  }

  async findDisputeById(id: string): Promise<DisputeRecord | null> {
    const res = await this.db.query<DisputeRow>(`SELECT * FROM disputes WHERE id = $1`, [id]);
    return res.rows[0] ? mapDispute(res.rows[0]) : null;
  }

  async updateDispute(
    id: string,
    patch: {
      status: DisputeStatus;
      resolutionNotes?: string | null;
      assignedToUserId?: string | null;
    }
  ): Promise<DisputeRecord> {
    const res = await this.db.query<DisputeRow>(
      `UPDATE disputes
       SET status = $2,
           resolution_notes = COALESCE($3, resolution_notes),
           assigned_to_user_id = COALESCE($4, assigned_to_user_id),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id, patch.status, patch.resolutionNotes ?? null, patch.assignedToUserId ?? null]
    );
    if (!res.rows[0]) throw new NotFoundError("Dispute");
    return mapDispute(res.rows[0]);
  }

  async listDisputes(params: {
    openedByUserId?: string;
    status?: DisputeStatus;
    page: number;
    limit: number;
  }): Promise<{ items: DisputeRecord[]; total: number }> {
    const conds: string[] = [];
    const values: unknown[] = [];
    if (params.openedByUserId) {
      values.push(params.openedByUserId);
      conds.push(`opened_by_user_id = $${values.length}`);
    }
    if (params.status) {
      values.push(params.status);
      conds.push(`status = $${values.length}`);
    }
    const where = conds.length > 0 ? `WHERE ${conds.join(" AND ")}` : "";
    const countRes = await this.db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM disputes ${where}`,
      values
    );
    const offset = (params.page - 1) * params.limit;
    values.push(params.limit, offset);
    const rows = await this.db.query<DisputeRow>(
      `SELECT * FROM disputes ${where} ORDER BY created_at DESC LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );
    return {
      items: rows.rows.map(mapDispute),
      total: Number(countRes.rows[0]?.count ?? 0),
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
    return this.db.withTransaction(async (client) => {
      const runRes = await client.query<ReconRunRow>(
        `INSERT INTO reconciliation_runs (
           run_date, source_name, total_records, matched_count,
           discrepancy_count, status, summary_json, started_by_user_id, completed_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, NOW())
         RETURNING *`,
        [
          input.runDate,
          input.sourceName,
          input.totalRecords,
          input.matchedCount,
          input.discrepancyCount,
          input.status,
          JSON.stringify(input.summary ?? {}),
          input.startedByUserId,
        ]
      );
      const runRow = runRes.rows[0]!;
      const items: ReconciliationItemRecord[] = [];
      for (const item of input.items) {
        const itemRes = await client.query<ReconItemRow>(
          `INSERT INTO reconciliation_items (
             run_id, ledger_transaction_id, external_reference,
             ledger_amount, external_amount, discrepancy_type, status, notes
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING *`,
          [
            runRow.id,
            item.ledgerTransactionId,
            item.externalReference,
            item.ledgerAmount,
            item.externalAmount,
            item.discrepancyType,
            item.status,
            item.notes ?? null,
          ]
        );
        items.push(mapReconItem(itemRes.rows[0]!));
      }
      return mapReconRun(runRow, items);
    });
  }

  async findReconciliationRunById(runId: string): Promise<ReconciliationRunRecord | null> {
    const runRes = await this.db.query<ReconRunRow>(
      `SELECT * FROM reconciliation_runs WHERE id = $1`,
      [runId]
    );
    if (!runRes.rows[0]) return null;
    const itemsRes = await this.db.query<ReconItemRow>(
      `SELECT * FROM reconciliation_items WHERE run_id = $1 ORDER BY created_at ASC`,
      [runId]
    );
    return mapReconRun(runRes.rows[0], itemsRes.rows.map(mapReconItem));
  }

  async listReconciliationRuns(params: {
    page: number;
    limit: number;
  }): Promise<{ items: ReconciliationRunRecord[]; total: number }> {
    const countRes = await this.db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM reconciliation_runs`
    );
    const offset = (params.page - 1) * params.limit;
    const rows = await this.db.query<ReconRunRow>(
      `SELECT * FROM reconciliation_runs ORDER BY created_at DESC LIMIT $1 OFFSET $2`,
      [params.limit, offset]
    );
    return {
      items: rows.rows.map((r) => mapReconRun(r)),
      total: Number(countRes.rows[0]?.count ?? 0),
    };
  }

  async resolveReconciliationItem(
    itemId: string,
    status: "RESOLVED" | "UNRESOLVED",
    notes: string
  ): Promise<ReconciliationItemRecord> {
    const res = await this.db.query<ReconItemRow>(
      `UPDATE reconciliation_items SET status = $2, notes = $3 WHERE id = $1 RETURNING *`,
      [itemId, status, notes]
    );
    if (!res.rows[0]) throw new NotFoundError("ReconciliationItem");
    return mapReconItem(res.rows[0]);
  }
}
