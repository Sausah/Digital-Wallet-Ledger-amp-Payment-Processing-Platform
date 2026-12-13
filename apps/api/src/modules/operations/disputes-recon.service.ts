import {
  CurrencyCode,
  DisputeDTO,
  DisputeStatus,
  PaginationMeta,
  ReconciliationItemDTO,
  ReconciliationRunDTO,
  UserRole,
} from "@fincore/shared-types";
import { BusinessRuleError, ForbiddenError, NotFoundError } from "../../core/errors";
import { AuthRepository } from "../auth/auth.repository";
import { RequestMeta } from "../auth/auth.service";
import { LedgerRepository } from "../ledger/ledger.repository";
import { formatMicrosToMoney, parseMoneyToMicros } from "../ledger/money";
import {
  OperationsRepository,
  toDisputeDTO,
  toReconciliationItemDTO,
  toReconciliationRunDTO,
} from "./operations.repository";

const STAFF_DISPUTE_ROLES: UserRole[] = [
  "SUPPORT_AGENT",
  "OPERATIONS_ANALYST",
  "FINANCE_ADMIN",
  "PLATFORM_ADMIN",
];

export class DisputesAndReconService {
  constructor(
    private readonly ledgerRepo: LedgerRepository,
    private readonly opsRepo: OperationsRepository,
    private readonly authRepo: AuthRepository
  ) {}

  async openDispute(
    actorUserId: string,
    actorRole: UserRole,
    input: {
      transactionId: string;
      paymentIntentId?: string;
      reasonCode: string;
      evidence: Record<string, unknown>;
    },
    meta: RequestMeta
  ): Promise<DisputeDTO> {
    const tx = await this.ledgerRepo.getLedgerTransactionById(input.transactionId);
    if (!tx) throw new NotFoundError("LedgerTransaction");

    if (!STAFF_DISPUTE_ROLES.includes(actorRole)) {
      let participant = false;
      for (const e of tx.entries ?? []) {
        const w = await this.ledgerRepo.findWalletById(e.walletId);
        if (w && w.ownerUserId === actorUserId) {
          participant = true;
          break;
        }
      }
      if (!participant) {
        throw new ForbiddenError("You can only open disputes on your own transactions");
      }
    }

    const created = await this.opsRepo.createDispute({
      transactionId: tx.id,
      paymentIntentId: input.paymentIntentId ?? null,
      openedByUserId: actorUserId,
      reasonCode: input.reasonCode,
      evidence: input.evidence,
    });

    await this.authRepo.insertAuditLog({
      correlationId: meta.correlationId,
      actorUserId,
      actorRole,
      action: "DISPUTE_OPENED",
      resourceType: "DISPUTE",
      resourceId: created.id,
      afterState: { transactionId: tx.id, reasonCode: input.reasonCode },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return toDisputeDTO(created);
  }

  async updateDispute(
    actorUserId: string,
    actorRole: UserRole,
    disputeId: string,
    input: {
      status: DisputeStatus;
      resolutionNotes?: string;
      assignedToUserId?: string;
    },
    meta: RequestMeta
  ): Promise<DisputeDTO> {
    const existing = await this.opsRepo.findDisputeById(disputeId);
    if (!existing) throw new NotFoundError("Dispute");
    if (existing.status === "CLOSED") {
      throw new BusinessRuleError("DISPUTE_CLOSED", "Closed disputes cannot be modified");
    }

    const updated = await this.opsRepo.updateDispute(disputeId, input);
    await this.authRepo.insertAuditLog({
      correlationId: meta.correlationId,
      actorUserId,
      actorRole,
      action: "DISPUTE_UPDATED",
      resourceType: "DISPUTE",
      resourceId: disputeId,
      beforeState: { status: existing.status },
      afterState: { status: updated.status, resolutionNotes: updated.resolutionNotes },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return toDisputeDTO(updated);
  }

  async listDisputes(
    actorUserId: string,
    actorRole: UserRole,
    params: { status?: DisputeStatus; page: number; limit: number }
  ): Promise<{ data: DisputeDTO[]; pagination: PaginationMeta }> {
    const isStaff = STAFF_DISPUTE_ROLES.includes(actorRole);
    const { items, total } = await this.opsRepo.listDisputes({
      openedByUserId: isStaff ? undefined : actorUserId,
      status: params.status,
      page: params.page,
      limit: params.limit,
    });
    return {
      data: items.map(toDisputeDTO),
      pagination: {
        page: params.page,
        limit: params.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / params.limit)),
      },
    };
  }

  async runReconciliation(
    actorUserId: string,
    actorRole: UserRole,
    input: {
      runDate: string;
      sourceName: string;
      externalRecords: Array<{
        externalReference: string;
        amount: string;
        currency: CurrencyCode;
      }>;
    },
    meta: RequestMeta
  ): Promise<ReconciliationRunDTO> {
    const ledgerTxs = await this.ledgerRepo.listLedgerTransactions({ page: 1, limit: 500 });
    const ledgerByRef = new Map(ledgerTxs.items.map((tx) => [tx.referenceCode, tx]));
    const seenLedgerRefs = new Set<string>();

    const items: Array<{
      ledgerTransactionId: string | null;
      externalReference: string | null;
      ledgerAmount: string | null;
      externalAmount: string | null;
      discrepancyType: "NONE" | "AMOUNT_MISMATCH" | "MISSING_EXTERNAL" | "MISSING_LEDGER";
      status: "MATCHED" | "UNRESOLVED" | "RESOLVED";
      notes?: string | null;
    }> = [];

    let matchedCount = 0;
    let discrepancyCount = 0;

    for (const ext of input.externalRecords) {
      const extMicros = parseMoneyToMicros(ext.amount);
      const extFormatted = formatMicrosToMoney(extMicros);
      const matchedTx = ledgerByRef.get(ext.externalReference);

      if (!matchedTx) {
        discrepancyCount += 1;
        items.push({
          ledgerTransactionId: null,
          externalReference: ext.externalReference,
          ledgerAmount: null,
          externalAmount: extFormatted,
          discrepancyType: "MISSING_LEDGER",
          status: "UNRESOLVED",
          notes: `External reference ${ext.externalReference} not found in FinCore ledger`,
        });
        continue;
      }

      seenLedgerRefs.add(matchedTx.referenceCode);
      const debitMicros = (matchedTx.entries ?? [])
        .filter((e) => e.entryType === "DEBIT")
        .reduce((sum, e) => sum + parseMoneyToMicros(e.amount), 0n);
      const ledgerCurrency = matchedTx.entries?.[0]?.currency;

      if (debitMicros === extMicros && ledgerCurrency === ext.currency) {
        matchedCount += 1;
        items.push({
          ledgerTransactionId: matchedTx.id,
          externalReference: ext.externalReference,
          ledgerAmount: formatMicrosToMoney(debitMicros),
          externalAmount: extFormatted,
          discrepancyType: "NONE",
          status: "MATCHED",
        });
      } else {
        discrepancyCount += 1;
        items.push({
          ledgerTransactionId: matchedTx.id,
          externalReference: ext.externalReference,
          ledgerAmount: formatMicrosToMoney(debitMicros),
          externalAmount: extFormatted,
          discrepancyType: "AMOUNT_MISMATCH",
          status: "UNRESOLVED",
          notes: `Mismatch: ledger=${formatMicrosToMoney(debitMicros)} ${ledgerCurrency ?? ""}, external=${extFormatted} ${ext.currency}`,
        });
      }
    }

    // Detect ledger transactions on runDate missing from external settlement batch
    for (const tx of ledgerTxs.items) {
      const txDate = tx.createdAt.toISOString().slice(0, 10);
      if (txDate === input.runDate && !seenLedgerRefs.has(tx.referenceCode)) {
        const debitMicros = (tx.entries ?? [])
          .filter((e) => e.entryType === "DEBIT")
          .reduce((sum, e) => sum + parseMoneyToMicros(e.amount), 0n);
        discrepancyCount += 1;
        items.push({
          ledgerTransactionId: tx.id,
          externalReference: tx.referenceCode,
          ledgerAmount: formatMicrosToMoney(debitMicros),
          externalAmount: null,
          discrepancyType: "MISSING_EXTERNAL",
          status: "UNRESOLVED",
          notes: `Ledger transaction ${tx.referenceCode} missing from external batch`,
        });
      }
    }

    const run = await this.opsRepo.createReconciliationRun({
      runDate: input.runDate,
      sourceName: input.sourceName,
      totalRecords: items.length,
      matchedCount,
      discrepancyCount,
      status: "COMPLETED",
      summary: {
        matchedCount,
        discrepancyCount,
      },
      startedByUserId: actorUserId,
      items,
    });

    await this.authRepo.insertAuditLog({
      correlationId: meta.correlationId,
      actorUserId,
      actorRole,
      action: "RECONCILIATION_RUN_COMPLETED",
      resourceType: "RECONCILIATION_RUN",
      resourceId: run.id,
      afterState: {
        totalRecords: run.totalRecords,
        matchedCount: run.matchedCount,
        discrepancyCount: run.discrepancyCount,
      },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return toReconciliationRunDTO(run);
  }

  async getReconciliationRun(runId: string): Promise<ReconciliationRunDTO> {
    const run = await this.opsRepo.findReconciliationRunById(runId);
    if (!run) throw new NotFoundError("ReconciliationRun");
    return toReconciliationRunDTO(run);
  }

  async listReconciliationRuns(
    page: number,
    limit: number
  ): Promise<{ data: ReconciliationRunDTO[]; pagination: PaginationMeta }> {
    const { items, total } = await this.opsRepo.listReconciliationRuns({ page, limit });
    return {
      data: items.map(toReconciliationRunDTO),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async resolveReconciliationItem(
    actorUserId: string,
    actorRole: UserRole,
    itemId: string,
    status: "RESOLVED" | "UNRESOLVED",
    notes: string,
    meta: RequestMeta
  ): Promise<ReconciliationItemDTO> {
    const updated = await this.opsRepo.resolveReconciliationItem(itemId, status, notes);
    await this.authRepo.insertAuditLog({
      correlationId: meta.correlationId,
      actorUserId,
      actorRole,
      action: "RECONCILIATION_ITEM_UPDATED",
      resourceType: "RECONCILIATION_ITEM",
      resourceId: itemId,
      afterState: { status, notes },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
    return toReconciliationItemDTO(updated);
  }
}
