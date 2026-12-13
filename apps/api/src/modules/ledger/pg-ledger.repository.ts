import {
  BeneficiaryStatus,
  CurrencyCode,
  LedgerTxStatus,
  LedgerTxType,
  TrialBalanceRowDTO,
  WalletStatus,
  WalletType,
} from "@fincore/shared-types";
import { DbClient, DbProvider } from "../../core/db";
import { BusinessRuleError, ConflictError, NotFoundError } from "../../core/errors";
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

interface WalletRow {
  id: string;
  owner_user_id: string | null;
  account_number: string;
  wallet_type: WalletType;
  currency: CurrencyCode;
  status: WalletStatus;
  cached_balance: string;
  version: string | number;
  created_at: Date;
  updated_at: Date;
}

interface BeneficiaryRow {
  id: string;
  owner_user_id: string;
  nickname: string;
  recipient_name: string;
  account_identifier: string;
  routing_code_sim: string | null;
  currency: CurrencyCode;
  status: BeneficiaryStatus;
  created_at: Date;
  updated_at: Date;
}

interface LedgerTxRow {
  id: string;
  reference_code: string;
  tx_type: LedgerTxType;
  status: LedgerTxStatus;
  idempotency_key: string | null;
  initiated_by_user_id: string | null;
  description: string;
  metadata_json: Record<string, unknown>;
  posted_at: Date | null;
  created_at: Date;
}

interface LedgerEntryRow {
  id: string;
  transaction_id: string;
  wallet_id: string;
  entry_type: "DEBIT" | "CREDIT";
  amount: string;
  currency: CurrencyCode;
  balance_after: string;
  created_at: Date;
}

function mapWallet(r: WalletRow): WalletRecord {
  return {
    id: r.id,
    ownerUserId: r.owner_user_id,
    accountNumber: r.account_number,
    walletType: r.wallet_type,
    currency: r.currency,
    status: r.status,
    cachedBalance: formatMicrosToMoney(parseSignedMoneyToMicros(String(r.cached_balance))),
    version: Number(r.version),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapBeneficiary(r: BeneficiaryRow): BeneficiaryRecord {
  return {
    id: r.id,
    ownerUserId: r.owner_user_id,
    nickname: r.nickname,
    recipientName: r.recipient_name,
    accountIdentifier: r.account_identifier,
    routingCodeSim: r.routing_code_sim,
    currency: r.currency,
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapLedgerTx(r: LedgerTxRow, entries?: LedgerEntryRecord[]): LedgerTransactionRecord {
  return {
    id: r.id,
    referenceCode: r.reference_code,
    txType: r.tx_type,
    status: r.status,
    idempotencyKey: r.idempotency_key,
    initiatedByUserId: r.initiated_by_user_id,
    description: r.description,
    metadata: r.metadata_json ?? {},
    postedAt: r.posted_at,
    createdAt: r.created_at,
    ...(entries ? { entries } : {}),
  };
}

function mapLedgerEntry(r: LedgerEntryRow): LedgerEntryRecord {
  return {
    id: r.id,
    transactionId: r.transaction_id,
    walletId: r.wallet_id,
    entryType: r.entry_type,
    amount: formatMicrosToMoney(parseMoneyToMicros(String(r.amount))),
    currency: r.currency,
    balanceAfter: formatMicrosToMoney(parseSignedMoneyToMicros(String(r.balance_after))),
    createdAt: r.created_at,
  };
}

export class PgLedgerRepository implements LedgerRepository {
  constructor(private readonly db: DbProvider) {}

  async createWallet(input: {
    ownerUserId: string | null;
    accountNumber: string;
    walletType: WalletType;
    currency: CurrencyCode;
  }): Promise<WalletRecord> {
    const res = await this.db.query<WalletRow>(
      `INSERT INTO wallets (owner_user_id, account_number, wallet_type, currency)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [input.ownerUserId, input.accountNumber, input.walletType, input.currency]
    );
    return mapWallet(res.rows[0]!);
  }

  async ensureSystemWallet(walletType: WalletType, currency: CurrencyCode): Promise<WalletRecord> {
    const existing = await this.db.query<WalletRow>(
      `SELECT * FROM wallets
       WHERE wallet_type = $1 AND currency = $2 AND owner_user_id IS NULL
       ORDER BY created_at ASC
       LIMIT 1`,
      [walletType, currency]
    );
    if (existing.rows[0]) {
      return mapWallet(existing.rows[0]);
    }
    const prefix = walletType.replace("SYSTEM_", "").slice(0, 3);
    const accountNumber = `SYS-${prefix}-${currency}-AUTO`;
    return this.createWallet({
      ownerUserId: null,
      accountNumber,
      walletType,
      currency,
    });
  }

  async findWalletById(walletId: string): Promise<WalletRecord | null> {
    const res = await this.db.query<WalletRow>(`SELECT * FROM wallets WHERE id = $1`, [walletId]);
    return res.rows[0] ? mapWallet(res.rows[0]) : null;
  }

  async listWallets(params: {
    ownerUserId?: string;
    currency?: CurrencyCode;
    status?: WalletStatus;
    page: number;
    limit: number;
  }): Promise<{ items: WalletRecord[]; total: number }> {
    const conds: string[] = [];
    const values: unknown[] = [];

    if (params.ownerUserId) {
      values.push(params.ownerUserId);
      conds.push(`owner_user_id = $${values.length}`);
    }
    if (params.currency) {
      values.push(params.currency);
      conds.push(`currency = $${values.length}`);
    }
    if (params.status) {
      values.push(params.status);
      conds.push(`status = $${values.length}`);
    }

    const where = conds.length > 0 ? `WHERE ${conds.join(" AND ")}` : "";
    const countRes = await this.db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM wallets ${where}`,
      values
    );

    const offset = (params.page - 1) * params.limit;
    values.push(params.limit, offset);
    const rows = await this.db.query<WalletRow>(
      `SELECT * FROM wallets ${where} ORDER BY created_at DESC LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );

    return {
      items: rows.rows.map(mapWallet),
      total: Number(countRes.rows[0]?.count ?? 0),
    };
  }

  async updateWalletStatus(walletId: string, status: WalletStatus): Promise<WalletRecord> {
    const res = await this.db.query<WalletRow>(
      `UPDATE wallets
       SET status = $2, version = version + 1, updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [walletId, status]
    );
    if (!res.rows[0]) throw new NotFoundError("Wallet");
    return mapWallet(res.rows[0]);
  }

  async createBeneficiary(input: {
    ownerUserId: string;
    nickname: string;
    recipientName: string;
    accountIdentifier: string;
    routingCodeSim?: string | null;
    currency: CurrencyCode;
  }): Promise<BeneficiaryRecord> {
    const res = await this.db.query<BeneficiaryRow>(
      `INSERT INTO beneficiaries (owner_user_id, nickname, recipient_name, account_identifier, routing_code_sim, currency)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        input.ownerUserId,
        input.nickname,
        input.recipientName,
        input.accountIdentifier,
        input.routingCodeSim ?? null,
        input.currency,
      ]
    );
    return mapBeneficiary(res.rows[0]!);
  }

  async findBeneficiaryById(beneficiaryId: string): Promise<BeneficiaryRecord | null> {
    const res = await this.db.query<BeneficiaryRow>(
      `SELECT * FROM beneficiaries WHERE id = $1`,
      [beneficiaryId]
    );
    return res.rows[0] ? mapBeneficiary(res.rows[0]) : null;
  }

  async listBeneficiaries(params: {
    ownerUserId: string;
    currency?: CurrencyCode;
    page: number;
    limit: number;
  }): Promise<{ items: BeneficiaryRecord[]; total: number }> {
    const conds: string[] = [`owner_user_id = $1`, `status <> 'REMOVED'`];
    const values: unknown[] = [params.ownerUserId];

    if (params.currency) {
      values.push(params.currency);
      conds.push(`currency = $${values.length}`);
    }

    const where = `WHERE ${conds.join(" AND ")}`;
    const countRes = await this.db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM beneficiaries ${where}`,
      values
    );

    const offset = (params.page - 1) * params.limit;
    values.push(params.limit, offset);
    const rows = await this.db.query<BeneficiaryRow>(
      `SELECT * FROM beneficiaries ${where} ORDER BY created_at DESC LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );

    return {
      items: rows.rows.map(mapBeneficiary),
      total: Number(countRes.rows[0]?.count ?? 0),
    };
  }

  async removeBeneficiary(beneficiaryId: string): Promise<BeneficiaryRecord> {
    const res = await this.db.query<BeneficiaryRow>(
      `UPDATE beneficiaries
       SET status = 'REMOVED', updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [beneficiaryId]
    );
    if (!res.rows[0]) throw new NotFoundError("Beneficiary");
    return mapBeneficiary(res.rows[0]);
  }

  async findIdempotencyRecord(
    actorUserId: string,
    scope: string,
    idempotencyKey: string
  ): Promise<IdempotencyRecord | null> {
    const res = await this.db.query<{
      actor_user_id: string;
      scope: string;
      idempotency_key: string;
      request_hash: string;
      response_status: number | null;
      response_body_json: unknown;
    }>(
      `SELECT actor_user_id, scope, idempotency_key, request_hash, response_status, response_body_json
       FROM idempotency_keys
       WHERE actor_user_id = $1 AND scope = $2 AND idempotency_key = $3`,
      [actorUserId, scope, idempotencyKey]
    );
    const r = res.rows[0];
    if (!r || r.response_status === null) return null;
    return {
      actorUserId: r.actor_user_id,
      scope: r.scope,
      idempotencyKey: r.idempotency_key,
      requestHash: r.request_hash,
      responseStatus: r.response_status,
      responseBody: r.response_body_json,
    };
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

    // Validate debit == credit per currency using exact bigint micros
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

    return this.db.withTransaction(async (client: DbClient) => {
      if (input.idempotencyKey && input.idempotencyScope && input.requestHash) {
        const existingIdem = await client.query<{
          request_hash: string;
          response_body_json: { transactionId?: string } | null;
        }>(
          `SELECT request_hash, response_body_json
           FROM idempotency_keys
           WHERE actor_user_id = $1 AND scope = $2 AND idempotency_key = $3
           FOR UPDATE`,
          [input.initiatedByUserId, input.idempotencyScope, input.idempotencyKey]
        );

        if (existingIdem.rows[0]) {
          if (existingIdem.rows[0].request_hash !== input.requestHash) {
            throw new ConflictError(
              "Idempotency key already used with different request parameters",
              "IDEMPOTENCY_CONFLICT"
            );
          }
          const txId = existingIdem.rows[0].response_body_json?.transactionId;
          if (txId) {
            const replayedTx = await this.loadTxWithEntries(client, txId);
            const walletIds = Array.from(new Set(input.postings.map((p) => p.walletId)));
            const walletRes = await client.query<WalletRow>(
              `SELECT * FROM wallets WHERE id = ANY($1::uuid[])`,
              [walletIds]
            );
            return {
              transaction: replayedTx,
              entries: replayedTx.entries ?? [],
              wallets: walletRes.rows.map(mapWallet),
              replayed: true,
            };
          }
        }
      }

      // Deterministic sorted wallet locking prevents concurrent transfer deadlocks.
      const uniqueWalletIds = Array.from(new Set(input.postings.map((p) => p.walletId))).sort();
      const lockedWalletsRes = await client.query<WalletRow>(
        `SELECT * FROM wallets WHERE id = ANY($1::uuid[]) ORDER BY id ASC FOR UPDATE`,
        [uniqueWalletIds]
      );

      if (lockedWalletsRes.rows.length !== uniqueWalletIds.length) {
        throw new NotFoundError("Wallet");
      }

      const walletMap = new Map<string, WalletRecord>();
      const balanceMicrosMap = new Map<string, bigint>();
      for (const row of lockedWalletsRes.rows) {
        const w = mapWallet(row);
        walletMap.set(w.id, w);
        balanceMicrosMap.set(w.id, parseSignedMoneyToMicros(w.cachedBalance));
      }

      const txRes = await client.query<LedgerTxRow>(
        `INSERT INTO ledger_transactions (
           reference_code, tx_type, status, idempotency_key,
           initiated_by_user_id, description, metadata_json, posted_at
         )
         VALUES ($1, $2, 'POSTED', $3, $4, $5, $6::jsonb, NOW())
         RETURNING *`,
        [
          input.referenceCode,
          input.txType,
          input.idempotencyKey,
          input.initiatedByUserId,
          input.description,
          JSON.stringify(input.metadata ?? {}),
        ]
      );
      const txRow = txRes.rows[0]!;
      const entries: LedgerEntryRecord[] = [];

      for (const posting of input.postings) {
        const wallet = walletMap.get(posting.walletId);
        if (!wallet) throw new NotFoundError("Wallet");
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

        const currentMicros = balanceMicrosMap.get(wallet.id)!;
        const deltaMicros = parseMoneyToMicros(posting.amount);
        const nextMicros =
          posting.entryType === "CREDIT"
            ? currentMicros + deltaMicros
            : currentMicros - deltaMicros;

        if (wallet.walletType === "CUSTOMER" && nextMicros < 0n) {
          throw new BusinessRuleError(
            "INSUFFICIENT_FUNDS",
            `Insufficient balance in wallet ${wallet.accountNumber}`
          );
        }

        balanceMicrosMap.set(wallet.id, nextMicros);
        const balanceAfterStr = formatMicrosToMoney(nextMicros);

        const entryRes = await client.query<LedgerEntryRow>(
          `INSERT INTO ledger_entries (transaction_id, wallet_id, entry_type, amount, currency, balance_after)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING *`,
          [txRow.id, wallet.id, posting.entryType, posting.amount, posting.currency, balanceAfterStr]
        );
        entries.push(mapLedgerEntry(entryRes.rows[0]!));
      }

      const updatedWallets: WalletRecord[] = [];
      for (const walletId of uniqueWalletIds) {
        const finalBalance = formatMicrosToMoney(balanceMicrosMap.get(walletId)!);
        const wUpd = await client.query<WalletRow>(
          `UPDATE wallets
           SET cached_balance = $2, version = version + 1, updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [walletId, finalBalance]
        );
        updatedWallets.push(mapWallet(wUpd.rows[0]!));
      }

      await client.query(
        `INSERT INTO audit_logs (
           correlation_id, actor_user_id, actor_role, action,
           resource_type, resource_id, after_state_json
         )
         VALUES ($1, $2, $3, $4, 'LEDGER_TRANSACTION', $5, $6::jsonb)`,
        [
          input.correlationId,
          input.initiatedByUserId,
          input.actorRole,
          `LEDGER_${input.txType}_POSTED`,
          txRow.id,
          JSON.stringify({ referenceCode: txRow.reference_code, postings: input.postings }),
        ]
      );

      if (input.idempotencyKey && input.idempotencyScope && input.requestHash) {
        await client.query(
          `INSERT INTO idempotency_keys (
             actor_user_id, scope, idempotency_key, request_hash, response_status, response_body_json
           )
           VALUES ($1, $2, $3, $4, 201, $5::jsonb)
           ON CONFLICT (actor_user_id, scope, idempotency_key) DO NOTHING`,
          [
            input.initiatedByUserId,
            input.idempotencyScope,
            input.idempotencyKey,
            input.requestHash,
            JSON.stringify({ transactionId: txRow.id }),
          ]
        );
      }

      return {
        transaction: mapLedgerTx(txRow, entries),
        entries,
        wallets: updatedWallets,
        replayed: false,
      };
    });
  }

  private async loadTxWithEntries(
    client: DbClient,
    txId: string
  ): Promise<LedgerTransactionRecord> {
    const txRes = await client.query<LedgerTxRow>(
      `SELECT * FROM ledger_transactions WHERE id = $1`,
      [txId]
    );
    if (!txRes.rows[0]) throw new NotFoundError("LedgerTransaction");
    const entryRes = await client.query<LedgerEntryRow>(
      `SELECT * FROM ledger_entries WHERE transaction_id = $1 ORDER BY created_at ASC`,
      [txId]
    );
    return mapLedgerTx(txRes.rows[0], entryRes.rows.map(mapLedgerEntry));
  }

  async getLedgerTransactionById(txId: string): Promise<LedgerTransactionRecord | null> {
    const txRes = await this.db.query<LedgerTxRow>(
      `SELECT * FROM ledger_transactions WHERE id = $1`,
      [txId]
    );
    if (!txRes.rows[0]) return null;
    const entryRes = await this.db.query<LedgerEntryRow>(
      `SELECT * FROM ledger_entries WHERE transaction_id = $1 ORDER BY created_at ASC`,
      [txId]
    );
    return mapLedgerTx(txRes.rows[0], entryRes.rows.map(mapLedgerEntry));
  }

  async findLedgerTransactionByReference(
    referenceCode: string
  ): Promise<LedgerTransactionRecord | null> {
    const txRes = await this.db.query<LedgerTxRow>(
      `SELECT * FROM ledger_transactions WHERE reference_code = $1`,
      [referenceCode]
    );
    if (!txRes.rows[0]) return null;
    const entryRes = await this.db.query<LedgerEntryRow>(
      `SELECT * FROM ledger_entries WHERE transaction_id = $1 ORDER BY created_at ASC`,
      [txRes.rows[0].id]
    );
    return mapLedgerTx(txRes.rows[0], entryRes.rows.map(mapLedgerEntry));
  }

  async markTransactionReversed(txId: string): Promise<void> {
    await this.db.query(
      `UPDATE ledger_transactions SET status = 'REVERSED' WHERE id = $1`,
      [txId]
    );
  }

  async listLedgerTransactions(params: {
    ownerUserId?: string;
    walletId?: string;
    txType?: LedgerTxType;
    page: number;
    limit: number;
  }): Promise<{ items: LedgerTransactionRecord[]; total: number }> {
    const conds: string[] = [];
    const values: unknown[] = [];

    if (params.ownerUserId) {
      values.push(params.ownerUserId);
      conds.push(`EXISTS (
        SELECT 1 FROM ledger_entries le
        JOIN wallets w ON w.id = le.wallet_id
        WHERE le.transaction_id = lt.id AND w.owner_user_id = $${values.length}
      )`);
    }
    if (params.walletId) {
      values.push(params.walletId);
      conds.push(`EXISTS (
        SELECT 1 FROM ledger_entries le
        WHERE le.transaction_id = lt.id AND le.wallet_id = $${values.length}
      )`);
    }
    if (params.txType) {
      values.push(params.txType);
      conds.push(`lt.tx_type = $${values.length}`);
    }

    const where = conds.length > 0 ? `WHERE ${conds.join(" AND ")}` : "";
    const countRes = await this.db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM ledger_transactions lt ${where}`,
      values
    );

    const offset = (params.page - 1) * params.limit;
    values.push(params.limit, offset);
    const txRows = await this.db.query<LedgerTxRow>(
      `SELECT lt.* FROM ledger_transactions lt ${where}
       ORDER BY lt.created_at DESC LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );

    const items: LedgerTransactionRecord[] = [];
    for (const r of txRows.rows) {
      const entryRes = await this.db.query<LedgerEntryRow>(
        `SELECT * FROM ledger_entries WHERE transaction_id = $1 ORDER BY created_at ASC`,
        [r.id]
      );
      items.push(mapLedgerTx(r, entryRes.rows.map(mapLedgerEntry)));
    }

    return {
      items,
      total: Number(countRes.rows[0]?.count ?? 0),
    };
  }

  async listWalletEntries(params: {
    walletId: string;
    page: number;
    limit: number;
  }): Promise<{ items: LedgerEntryRecord[]; total: number }> {
    const countRes = await this.db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM ledger_entries WHERE wallet_id = $1`,
      [params.walletId]
    );
    const offset = (params.page - 1) * params.limit;
    const rows = await this.db.query<LedgerEntryRow>(
      `SELECT * FROM ledger_entries
       WHERE wallet_id = $1
       ORDER BY created_at DESC
       LIMIT $2 OFFSET $3`,
      [params.walletId, params.limit, offset]
    );
    return {
      items: rows.rows.map(mapLedgerEntry),
      total: Number(countRes.rows[0]?.count ?? 0),
    };
  }

  async listWalletEntriesInRange(params: {
    walletId: string;
    periodStart: Date;
    periodEnd: Date;
  }): Promise<{ openingBalance: string; entries: LedgerEntryRecord[] }> {
    const priorRes = await this.db.query<{
      net_balance: string;
    }>(
      `SELECT COALESCE(
         SUM(CASE WHEN entry_type = 'CREDIT' THEN amount ELSE -amount END),
         0
       )::text AS net_balance
       FROM ledger_entries
       WHERE wallet_id = $1 AND created_at < $2`,
      [params.walletId, params.periodStart]
    );

    const rows = await this.db.query<LedgerEntryRow>(
      `SELECT * FROM ledger_entries
       WHERE wallet_id = $1 AND created_at >= $2 AND created_at <= $3
       ORDER BY created_at ASC`,
      [params.walletId, params.periodStart, params.periodEnd]
    );

    const openingMicros = parseSignedMoneyToMicros(String(priorRes.rows[0]?.net_balance ?? "0"));
    return {
      openingBalance: formatMicrosToMoney(openingMicros),
      entries: rows.rows.map(mapLedgerEntry),
    };
  }

  async getTrialBalance(): Promise<TrialBalanceRowDTO[]> {
    const res = await this.db.query<{
      currency: CurrencyCode;
      total_debits: string;
      total_credits: string;
    }>(
      `SELECT
         currency,
         COALESCE(SUM(CASE WHEN entry_type = 'DEBIT' THEN amount ELSE 0 END), 0)::text AS total_debits,
         COALESCE(SUM(CASE WHEN entry_type = 'CREDIT' THEN amount ELSE 0 END), 0)::text AS total_credits
       FROM ledger_entries
       GROUP BY currency
       ORDER BY currency ASC`
    );

    return res.rows.map((r) => {
      const debits = parseMoneyToMicros(String(r.total_debits));
      const credits = parseMoneyToMicros(String(r.total_credits));
      return {
        currency: r.currency,
        totalDebits: formatMicrosToMoney(debits),
        totalCredits: formatMicrosToMoney(credits),
        balanced: debits === credits,
      };
    });
  }
}
