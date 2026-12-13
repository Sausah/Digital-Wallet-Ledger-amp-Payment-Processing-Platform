import crypto from "node:crypto";
import {
  CurrencyCode,
  FinancialStatementDTO,
  LedgerTransactionDTO,
  PaginationMeta,
  PaymentIntentDTO,
  RefundReversalDTO,
  TransferDTO,
  UserRole,
} from "@fincore/shared-types";
import {
  BusinessRuleError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../core/errors";
import { AuthRepository } from "../auth/auth.repository";
import { RequestMeta } from "../auth/auth.service";
import {
  LedgerRepository,
  toLedgerEntryDTO,
  toLedgerTransactionDTO,
} from "../ledger/ledger.repository";
import {
  formatMicrosToMoney,
  parseMoneyToMicros,
  parseSignedMoneyToMicros,
} from "../ledger/money";
import {
  OperationsRepository,
  toPaymentIntentDTO,
  toRefundReversalDTO,
  toTransferDTO,
} from "./operations.repository";

const STAFF_READ_ROLES: UserRole[] = [
  "SUPPORT_AGENT",
  "OPERATIONS_ANALYST",
  "FINANCE_ADMIN",
  "PLATFORM_ADMIN",
];

const REVERSAL_ROLES: UserRole[] = [
  "SUPPORT_AGENT",
  "OPERATIONS_ANALYST",
  "FINANCE_ADMIN",
  "PLATFORM_ADMIN",
];

function hashPayload(payload: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function genRef(prefix: string): string {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
}

export class TransfersAndPaymentsService {
  constructor(
    private readonly ledgerRepo: LedgerRepository,
    private readonly opsRepo: OperationsRepository,
    private readonly authRepo: AuthRepository
  ) {}

  async createTransfer(
    actorUserId: string,
    actorRole: UserRole,
    input: {
      senderWalletId: string;
      receiverWalletId: string;
      beneficiaryId?: string;
      amount: string;
      description: string;
    },
    idempotencyKey: string,
    meta: RequestMeta
  ): Promise<{ transfer: TransferDTO; transaction: LedgerTransactionDTO; replayed: boolean }> {
    if (input.senderWalletId === input.receiverWalletId) {
      throw new BusinessRuleError(
        "SAME_WALLET_TRANSFER",
        "Sender and receiver wallets must be different"
      );
    }

    const sender = await this.ledgerRepo.findWalletById(input.senderWalletId);
    if (!sender) throw new NotFoundError("Sender wallet");
    const receiver = await this.ledgerRepo.findWalletById(input.receiverWalletId);
    if (!receiver) throw new NotFoundError("Receiver wallet");

    if (
      sender.ownerUserId !== actorUserId &&
      actorRole !== "FINANCE_ADMIN" &&
      actorRole !== "PLATFORM_ADMIN"
    ) {
      throw new ForbiddenError("You are not authorized to transfer from this sender wallet");
    }

    if (sender.currency !== receiver.currency) {
      throw new BusinessRuleError(
        "CURRENCY_MISMATCH",
        `Cross-currency transfer (${sender.currency} -> ${receiver.currency}) requires explicit FX conversion`
      );
    }

    const normalizedAmount = formatMicrosToMoney(parseMoneyToMicros(input.amount));
    const requestHash = hashPayload({
      action: "TRANSFER",
      senderWalletId: input.senderWalletId,
      receiverWalletId: input.receiverWalletId,
      amount: normalizedAmount,
      description: input.description,
    });

    const ledgerRes = await this.ledgerRepo.postBalancedTransaction({
      referenceCode: genRef("TRF"),
      txType: "TRANSFER",
      idempotencyKey,
      idempotencyScope: `TRANSFER:${actorUserId}`,
      requestHash,
      initiatedByUserId: actorUserId,
      description: input.description,
      metadata: {
        senderWalletId: sender.id,
        receiverWalletId: receiver.id,
        beneficiaryId: input.beneficiaryId ?? null,
      },
      postings: [
        {
          walletId: sender.id,
          entryType: "DEBIT",
          amount: normalizedAmount,
          currency: sender.currency,
        },
        {
          walletId: receiver.id,
          entryType: "CREDIT",
          amount: normalizedAmount,
          currency: sender.currency,
        },
      ],
      correlationId: meta.correlationId,
      actorRole,
    });

    if (ledgerRes.replayed) {
      const existingTransfer = await this.opsRepo.findTransferByIdempotency(
        actorUserId,
        idempotencyKey
      );
      if (existingTransfer) {
        return {
          transfer: toTransferDTO(existingTransfer),
          transaction: toLedgerTransactionDTO(ledgerRes.transaction),
          replayed: true,
        };
      }
    }

    const transfer = await this.opsRepo.createTransfer({
      senderWalletId: sender.id,
      receiverWalletId: receiver.id,
      beneficiaryId: input.beneficiaryId ?? null,
      amount: normalizedAmount,
      currency: sender.currency,
      status: "COMPLETED",
      ledgerTransactionId: ledgerRes.transaction.id,
      idempotencyKey,
      initiatedByUserId: actorUserId,
    });

    return {
      transfer: toTransferDTO(transfer),
      transaction: toLedgerTransactionDTO(ledgerRes.transaction),
      replayed: false,
    };
  }

  async listTransfers(
    actorUserId: string,
    actorRole: UserRole,
    page: number,
    limit: number
  ): Promise<{ data: TransferDTO[]; pagination: PaginationMeta }> {
    let walletIds: string[] | undefined;
    if (!STAFF_READ_ROLES.includes(actorRole)) {
      const wallets = await this.ledgerRepo.listWallets({
        ownerUserId: actorUserId,
        page: 1,
        limit: 100,
      });
      walletIds = wallets.items.map((w) => w.id);
      if (walletIds.length === 0) {
        return {
          data: [],
          pagination: { page, limit, total: 0, totalPages: 1 },
        };
      }
    }

    const { items, total } = await this.opsRepo.listTransfers({
      walletIds,
      page,
      limit,
    });
    return {
      data: items.map(toTransferDTO),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async createPaymentIntent(
    actorUserId: string,
    actorRole: UserRole,
    input: {
      merchantWalletId: string;
      customerWalletId?: string;
      amount: string;
      currency: CurrencyCode;
      captureMethod: "AUTOMATIC" | "MANUAL";
      description: string;
    },
    idempotencyKey: string,
    meta: RequestMeta
  ): Promise<{ paymentIntent: PaymentIntentDTO; replayed: boolean }> {
    const merchantWallet = await this.ledgerRepo.findWalletById(input.merchantWalletId);
    if (!merchantWallet) throw new NotFoundError("Merchant wallet");
    if (
      merchantWallet.ownerUserId !== actorUserId &&
      !STAFF_READ_ROLES.includes(actorRole)
    ) {
      throw new ForbiddenError("You are not authorized to create payment intents for this merchant wallet");
    }
    if (merchantWallet.currency !== input.currency) {
      throw new BusinessRuleError(
        "CURRENCY_MISMATCH",
        `Merchant wallet currency ${merchantWallet.currency} does not match ${input.currency}`
      );
    }

    const normalizedAmount = formatMicrosToMoney(parseMoneyToMicros(input.amount));
    const existing = await this.opsRepo.findPaymentIntentByIdempotency(
      merchantWallet.id,
      idempotencyKey
    );
    if (existing) {
      if (existing.amount !== normalizedAmount || existing.currency !== input.currency) {
        throw new ConflictError(
          "Idempotency key already used for a different payment intent payload",
          "IDEMPOTENCY_CONFLICT"
        );
      }
      return { paymentIntent: toPaymentIntentDTO(existing), replayed: true };
    }

    const created = await this.opsRepo.createPaymentIntent({
      merchantWalletId: merchantWallet.id,
      customerWalletId: input.customerWalletId ?? null,
      amount: normalizedAmount,
      currency: input.currency,
      captureMethod: input.captureMethod,
      idempotencyKey,
      description: input.description,
    });

    await this.authRepo.insertAuditLog({
      correlationId: meta.correlationId,
      actorUserId,
      actorRole,
      action: "PAYMENT_INTENT_CREATED",
      resourceType: "PAYMENT_INTENT",
      resourceId: created.id,
      afterState: { amount: created.amount, currency: created.currency, captureMethod: created.captureMethod },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return { paymentIntent: toPaymentIntentDTO(created), replayed: false };
  }

  async authorizePaymentIntent(
    actorUserId: string,
    actorRole: UserRole,
    intentId: string,
    customerWalletId: string,
    meta: RequestMeta
  ): Promise<PaymentIntentDTO> {
    const intent = await this.opsRepo.findPaymentIntentById(intentId);
    if (!intent) throw new NotFoundError("PaymentIntent");

    if (intent.status !== "CREATED" && intent.status !== "REQUIRES_ACTION") {
      throw new BusinessRuleError(
        "INVALID_STATE_TRANSITION",
        `Cannot authorize payment intent in state ${intent.status}`
      );
    }

    const customerWallet = await this.ledgerRepo.findWalletById(customerWalletId);
    if (!customerWallet) throw new NotFoundError("Customer wallet");
    if (
      customerWallet.ownerUserId !== actorUserId &&
      actorRole !== "FINANCE_ADMIN" &&
      actorRole !== "PLATFORM_ADMIN"
    ) {
      throw new ForbiddenError("You are not authorized to pay with this customer wallet");
    }
    if (customerWallet.id === intent.merchantWalletId) {
      throw new BusinessRuleError("SAME_WALLET_PAYMENT", "Customer and merchant wallets must differ");
    }
    if (customerWallet.currency !== intent.currency) {
      throw new BusinessRuleError(
        "CURRENCY_MISMATCH",
        `Wallet currency ${customerWallet.currency} does not match ${intent.currency}`
      );
    }

    const now = new Date();
    if (intent.captureMethod === "AUTOMATIC") {
      const ledgerRes = await this.ledgerRepo.postBalancedTransaction({
        referenceCode: genRef("PAY"),
        txType: "PAYMENT_INTENT",
        idempotencyKey: `pi-auto-${intent.id}`,
        idempotencyScope: "PAYMENT_INTENT_CAPTURE",
        requestHash: hashPayload({ intentId: intent.id, customerWalletId }),
        initiatedByUserId: actorUserId,
        description: intent.description,
        metadata: { paymentIntentId: intent.id, captureMethod: "AUTOMATIC" },
        postings: [
          {
            walletId: customerWallet.id,
            entryType: "DEBIT",
            amount: intent.amount,
            currency: intent.currency,
          },
          {
            walletId: intent.merchantWalletId,
            entryType: "CREDIT",
            amount: intent.amount,
            currency: intent.currency,
          },
        ],
        correlationId: meta.correlationId,
        actorRole,
      });

      const updated = await this.opsRepo.updatePaymentIntent(intent.id, {
        customerWalletId: customerWallet.id,
        status: "CAPTURED",
        ledgerTransactionId: ledgerRes.transaction.id,
        authorizedAt: now,
        capturedAt: now,
      });
      return toPaymentIntentDTO(updated);
    }

    // MANUAL capture: reserve funds in SYSTEM_ESCROW
    const escrowWallet = await this.ledgerRepo.ensureSystemWallet("SYSTEM_ESCROW", intent.currency);
    await this.ledgerRepo.postBalancedTransaction({
      referenceCode: genRef("AUTH"),
      txType: "PAYMENT_INTENT",
      idempotencyKey: `pi-auth-${intent.id}`,
      idempotencyScope: "PAYMENT_INTENT_AUTH",
      requestHash: hashPayload({ intentId: intent.id, customerWalletId }),
      initiatedByUserId: actorUserId,
      description: `Authorization hold: ${intent.description}`,
      metadata: { paymentIntentId: intent.id, stage: "AUTHORIZED_ESCROW" },
      postings: [
        {
          walletId: customerWallet.id,
          entryType: "DEBIT",
          amount: intent.amount,
          currency: intent.currency,
        },
        {
          walletId: escrowWallet.id,
          entryType: "CREDIT",
          amount: intent.amount,
          currency: intent.currency,
        },
      ],
      correlationId: meta.correlationId,
      actorRole,
    });

    const updated = await this.opsRepo.updatePaymentIntent(intent.id, {
      customerWalletId: customerWallet.id,
      status: "AUTHORIZED",
      authorizedAt: now,
    });
    return toPaymentIntentDTO(updated);
  }

  async capturePaymentIntent(
    actorUserId: string,
    actorRole: UserRole,
    intentId: string,
    meta: RequestMeta
  ): Promise<PaymentIntentDTO> {
    const intent = await this.opsRepo.findPaymentIntentById(intentId);
    if (!intent) throw new NotFoundError("PaymentIntent");
    if (intent.status !== "AUTHORIZED") {
      throw new BusinessRuleError(
        "INVALID_STATE_TRANSITION",
        `Only AUTHORIZED payment intents can be captured (current: ${intent.status})`
      );
    }

    const merchantWallet = await this.ledgerRepo.findWalletById(intent.merchantWalletId);
    if (!merchantWallet) throw new NotFoundError("Merchant wallet");
    if (
      merchantWallet.ownerUserId !== actorUserId &&
      actorRole !== "FINANCE_ADMIN" &&
      actorRole !== "PLATFORM_ADMIN"
    ) {
      throw new ForbiddenError("You are not authorized to capture this payment intent");
    }

    const escrowWallet = await this.ledgerRepo.ensureSystemWallet("SYSTEM_ESCROW", intent.currency);
    const ledgerRes = await this.ledgerRepo.postBalancedTransaction({
      referenceCode: genRef("CAP"),
      txType: "PAYMENT_INTENT",
      idempotencyKey: `pi-cap-${intent.id}`,
      idempotencyScope: "PAYMENT_INTENT_CAPTURE",
      requestHash: hashPayload({ intentId: intent.id }),
      initiatedByUserId: actorUserId,
      description: `Captured payment: ${intent.description}`,
      metadata: {
        paymentIntentId: intent.id,
        customerWalletId: intent.customerWalletId,
        merchantWalletId: intent.merchantWalletId,
      },
      postings: [
        {
          walletId: escrowWallet.id,
          entryType: "DEBIT",
          amount: intent.amount,
          currency: intent.currency,
        },
        {
          walletId: intent.merchantWalletId,
          entryType: "CREDIT",
          amount: intent.amount,
          currency: intent.currency,
        },
      ],
      correlationId: meta.correlationId,
      actorRole,
    });

    const updated = await this.opsRepo.updatePaymentIntent(intent.id, {
      status: "CAPTURED",
      ledgerTransactionId: ledgerRes.transaction.id,
      capturedAt: new Date(),
    });
    return toPaymentIntentDTO(updated);
  }

  async cancelPaymentIntent(
    actorUserId: string,
    actorRole: UserRole,
    intentId: string,
    meta: RequestMeta
  ): Promise<PaymentIntentDTO> {
    const intent = await this.opsRepo.findPaymentIntentById(intentId);
    if (!intent) throw new NotFoundError("PaymentIntent");
    if (intent.status !== "CREATED" && intent.status !== "AUTHORIZED") {
      throw new BusinessRuleError(
        "INVALID_STATE_TRANSITION",
        `Cannot cancel payment intent in state ${intent.status}`
      );
    }

    const merchantWallet = await this.ledgerRepo.findWalletById(intent.merchantWalletId);
    const customerWallet = intent.customerWalletId
      ? await this.ledgerRepo.findWalletById(intent.customerWalletId)
      : null;

    if (
      merchantWallet?.ownerUserId !== actorUserId &&
      customerWallet?.ownerUserId !== actorUserId &&
      !STAFF_READ_ROLES.includes(actorRole)
    ) {
      throw new ForbiddenError("You are not authorized to cancel this payment intent");
    }

    if (intent.status === "AUTHORIZED" && intent.customerWalletId) {
      const escrowWallet = await this.ledgerRepo.ensureSystemWallet(
        "SYSTEM_ESCROW",
        intent.currency
      );
      await this.ledgerRepo.postBalancedTransaction({
        referenceCode: genRef("REL"),
        txType: "REVERSAL",
        idempotencyKey: `pi-cancel-${intent.id}`,
        idempotencyScope: "PAYMENT_INTENT_CANCEL",
        requestHash: hashPayload({ intentId: intent.id }),
        initiatedByUserId: actorUserId,
        description: `Release escrow hold for cancelled intent ${intent.id}`,
        metadata: { paymentIntentId: intent.id },
        postings: [
          {
            walletId: escrowWallet.id,
            entryType: "DEBIT",
            amount: intent.amount,
            currency: intent.currency,
          },
          {
            walletId: intent.customerWalletId,
            entryType: "CREDIT",
            amount: intent.amount,
            currency: intent.currency,
          },
        ],
        correlationId: meta.correlationId,
        actorRole,
      });
    }

    const updated = await this.opsRepo.updatePaymentIntent(intent.id, { status: "CANCELLED" });
    return toPaymentIntentDTO(updated);
  }

  async listPaymentIntents(
    actorUserId: string,
    actorRole: UserRole,
    page: number,
    limit: number
  ): Promise<{ data: PaymentIntentDTO[]; pagination: PaginationMeta }> {
    let walletIds: string[] | undefined;
    if (!STAFF_READ_ROLES.includes(actorRole)) {
      const wallets = await this.ledgerRepo.listWallets({
        ownerUserId: actorUserId,
        page: 1,
        limit: 100,
      });
      walletIds = wallets.items.map((w) => w.id);
      if (walletIds.length === 0) {
        return { data: [], pagination: { page, limit, total: 0, totalPages: 1 } };
      }
    }

    const { items, total } = await this.opsRepo.listPaymentIntents({ walletIds, page, limit });
    return {
      data: items.map(toPaymentIntentDTO),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async executeRefundOrReversal(
    actorUserId: string,
    actorRole: UserRole,
    input: {
      kind: "REFUND" | "REVERSAL";
      originalTransactionId: string;
      amount?: string;
      reason: string;
    },
    meta: RequestMeta
  ): Promise<{ refund: RefundReversalDTO; reversalTransaction: LedgerTransactionDTO }> {
    const originalTx = await this.ledgerRepo.getLedgerTransactionById(input.originalTransactionId);
    if (!originalTx || !originalTx.entries || originalTx.entries.length < 2) {
      throw new NotFoundError("Original ledger transaction");
    }

    if (originalTx.status === "REVERSED" || originalTx.status === "FAILED") {
      throw new BusinessRuleError(
        "ALREADY_REVERSED",
        `Transaction ${originalTx.referenceCode} cannot be reversed (status: ${originalTx.status})`
      );
    }

    const linkedIntent = await this.opsRepo.findPaymentIntentByLedgerTxId(originalTx.id);
    const linkedTransfer = await this.opsRepo.findTransferByLedgerTxId(originalTx.id);

    // Authorization: staff roles OR merchant owner on a captured payment intent refund
    const isStaff = REVERSAL_ROLES.includes(actorRole);
    let isMerchantRefund = false;
    if (input.kind === "REFUND" && linkedIntent) {
      const merchantWallet = await this.ledgerRepo.findWalletById(linkedIntent.merchantWalletId);
      if (merchantWallet && merchantWallet.ownerUserId === actorUserId) {
        isMerchantRefund = true;
      }
    }
    if (!isStaff && !isMerchantRefund) {
      throw new ForbiddenError("You are not authorized to issue refunds or reversals");
    }

    const debitEntries = originalTx.entries.filter((e) => e.entryType === "DEBIT");
    const creditEntries = originalTx.entries.filter((e) => e.entryType === "CREDIT");
    if (debitEntries.length !== 1 || creditEntries.length !== 1) {
      throw new BusinessRuleError(
        "COMPLEX_REVERSAL_UNSUPPORTED",
        "Atomic reversal requires a 2-leg original transaction"
      );
    }

    const origDebit = debitEntries[0]!;
    const origCredit = creditEntries[0]!;
    const originalMicros = parseMoneyToMicros(origDebit.amount);

    // For manual capture payment intents, originalTx debited SYSTEM_ESCROW -> merchant;
    // refunding must return funds to the customerWalletId recorded on the PaymentIntent!
    const returnToWalletId =
      linkedIntent && linkedIntent.customerWalletId
        ? linkedIntent.customerWalletId
        : origDebit.walletId;

    const priorRefunds = await this.opsRepo.listRefundsForOriginalTx(originalTx.id);
    const alreadyReversedMicros = priorRefunds
      .filter((r) => r.status === "COMPLETED")
      .reduce((sum, r) => sum + parseMoneyToMicros(r.amount), 0n);

    const requestedMicros = input.amount ? parseMoneyToMicros(input.amount) : originalMicros;
    if (requestedMicros <= 0n) {
      throw new BusinessRuleError("INVALID_AMOUNT", "Refund amount must be positive");
    }
    if (alreadyReversedMicros + requestedMicros > originalMicros) {
      throw new BusinessRuleError(
        "REFUND_EXCEEDS_ORIGINAL",
        `Requested amount exceeds remaining refundable balance (${formatMicrosToMoney(originalMicros - alreadyReversedMicros)})`
      );
    }

    const normalizedAmount = formatMicrosToMoney(requestedMicros);
    const reversalLedger = await this.ledgerRepo.postBalancedTransaction({
      referenceCode: genRef(input.kind === "REFUND" ? "RFD" : "REV"),
      txType: input.kind,
      idempotencyKey: null,
      initiatedByUserId: actorUserId,
      description: `${input.kind}: ${input.reason}`,
      metadata: {
        originalTransactionId: originalTx.id,
        reason: input.reason,
      },
      postings: [
        {
          walletId: origCredit.walletId,
          entryType: "DEBIT",
          amount: normalizedAmount,
          currency: origCredit.currency,
        },
        {
          walletId: returnToWalletId,
          entryType: "CREDIT",
          amount: normalizedAmount,
          currency: origDebit.currency,
        },
      ],
      correlationId: meta.correlationId,
      actorRole,
    });

    const isFullReversal = alreadyReversedMicros + requestedMicros === originalMicros;
    if (isFullReversal) {
      await this.ledgerRepo.markTransactionReversed(originalTx.id);
      if (linkedTransfer) {
        await this.opsRepo.updateTransferStatus(linkedTransfer.id, "REVERSED");
      }
      if (linkedIntent) {
        await this.opsRepo.updatePaymentIntent(linkedIntent.id, { status: "REFUNDED" });
      }
    }

    const refund = await this.opsRepo.createRefundReversal({
      kind: input.kind,
      originalTransactionId: originalTx.id,
      originalPaymentIntentId: linkedIntent?.id ?? null,
      reversalTransactionId: reversalLedger.transaction.id,
      amount: normalizedAmount,
      currency: origDebit.currency,
      reason: input.reason,
      status: "COMPLETED",
      initiatedByUserId: actorUserId,
      approvedByUserId: actorUserId,
    });

    return {
      refund: toRefundReversalDTO(refund),
      reversalTransaction: toLedgerTransactionDTO(reversalLedger.transaction),
    };
  }

  async getWalletFinancialStatement(
    actorUserId: string,
    actorRole: UserRole,
    walletId: string,
    periodStart: Date,
    periodEnd: Date
  ): Promise<FinancialStatementDTO> {
    const wallet = await this.ledgerRepo.findWalletById(walletId);
    if (!wallet) throw new NotFoundError("Wallet");
    if (wallet.ownerUserId !== actorUserId && !STAFF_READ_ROLES.includes(actorRole)) {
      throw new ForbiddenError("You are not authorized to generate a statement for this wallet");
    }

    const { openingBalance, entries } = await this.ledgerRepo.listWalletEntriesInRange({
      walletId,
      periodStart,
      periodEnd,
    });

    let creditsMicros = 0n;
    let debitsMicros = 0n;
    for (const e of entries) {
      const amt = parseMoneyToMicros(e.amount);
      if (e.entryType === "CREDIT") creditsMicros += amt;
      else debitsMicros += amt;
    }

    const openingMicros = parseSignedMoneyToMicros(openingBalance);
    const closingMicros = openingMicros + creditsMicros - debitsMicros;

    return {
      walletId: wallet.id,
      accountNumber: wallet.accountNumber,
      currency: wallet.currency,
      periodStart: periodStart.toISOString(),
      periodEnd: periodEnd.toISOString(),
      openingBalance,
      totalCredits: formatMicrosToMoney(creditsMicros),
      totalDebits: formatMicrosToMoney(debitsMicros),
      closingBalance: formatMicrosToMoney(closingMicros),
      entryCount: entries.length,
      entries: entries.map(toLedgerEntryDTO),
    };
  }
}
