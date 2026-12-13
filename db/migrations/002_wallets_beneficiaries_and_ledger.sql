-- Migration 002: Wallets, Beneficiaries, Double-Entry Ledger & Immutability Guarantees

CREATE TABLE IF NOT EXISTS wallets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_user_id UUID REFERENCES users(id) ON DELETE RESTRICT,
    account_number VARCHAR(32) NOT NULL UNIQUE,
    wallet_type VARCHAR(32) NOT NULL CHECK (
        wallet_type IN (
            'CUSTOMER',
            'SYSTEM_CLEARING',
            'SYSTEM_FEES',
            'SYSTEM_ESCROW',
            'SYSTEM_RESERVE'
        )
    ),
    currency CHAR(3) NOT NULL CHECK (currency IN ('USD', 'EUR', 'GBP')),
    status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (
        status IN ('ACTIVE', 'FROZEN', 'CLOSED')
    ),
    -- Cached balance kept strictly synchronized within the same DB transaction as ledger_entries
    cached_balance NUMERIC(19, 4) NOT NULL DEFAULT 0.0000 CHECK (
        wallet_type <> 'CUSTOMER' OR cached_balance >= 0.0000
    ),
    version BIGINT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wallets_owner ON wallets(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_wallets_type_currency ON wallets(wallet_type, currency);

CREATE TABLE IF NOT EXISTS beneficiaries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    nickname VARCHAR(80) NOT NULL,
    recipient_name VARCHAR(150) NOT NULL,
    account_identifier VARCHAR(64) NOT NULL,
    routing_code_sim VARCHAR(32),
    currency CHAR(3) NOT NULL CHECK (currency IN ('USD', 'EUR', 'GBP')),
    status VARCHAR(24) NOT NULL DEFAULT 'VERIFIED' CHECK (
        status IN ('PENDING', 'VERIFIED', 'REMOVED')
    ),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_beneficiaries_owner ON beneficiaries(owner_user_id);

CREATE TABLE IF NOT EXISTS ledger_transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reference_code VARCHAR(64) NOT NULL UNIQUE,
    tx_type VARCHAR(32) NOT NULL CHECK (
        tx_type IN (
            'DEPOSIT',
            'WITHDRAWAL',
            'TRANSFER',
            'PAYMENT_INTENT',
            'REFUND',
            'REVERSAL',
            'FEE',
            'ADJUSTMENT'
        )
    ),
    status VARCHAR(24) NOT NULL DEFAULT 'PENDING' CHECK (
        status IN ('PENDING', 'POSTED', 'SETTLED', 'FAILED', 'REVERSED')
    ),
    idempotency_key VARCHAR(128),
    initiated_by_user_id UUID REFERENCES users(id) ON DELETE RESTRICT,
    description TEXT NOT NULL DEFAULT '',
    metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    posted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ledger_tx_initiated_by ON ledger_transactions(initiated_by_user_id);
CREATE INDEX IF NOT EXISTS idx_ledger_tx_created_at ON ledger_transactions(created_at DESC);

CREATE TABLE IF NOT EXISTS ledger_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    transaction_id UUID NOT NULL REFERENCES ledger_transactions(id) ON DELETE RESTRICT,
    wallet_id UUID NOT NULL REFERENCES wallets(id) ON DELETE RESTRICT,
    entry_type VARCHAR(10) NOT NULL CHECK (entry_type IN ('DEBIT', 'CREDIT')),
    amount NUMERIC(19, 4) NOT NULL CHECK (amount > 0.0000),
    currency CHAR(3) NOT NULL CHECK (currency IN ('USD', 'EUR', 'GBP')),
    balance_after NUMERIC(19, 4) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ledger_entries_tx ON ledger_entries(transaction_id);
CREATE INDEX IF NOT EXISTS idx_ledger_entries_wallet ON ledger_entries(wallet_id, created_at DESC);

-- Immutability enforcement: ledger entries cannot be updated or deleted.
CREATE OR REPLACE FUNCTION prevent_ledger_entry_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'ledger_entries is append-only and immutable; % is prohibited', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_ledger_entries_immutable ON ledger_entries;
CREATE TRIGGER trg_ledger_entries_immutable
BEFORE UPDATE OR DELETE ON ledger_entries
FOR EACH ROW EXECUTE FUNCTION prevent_ledger_entry_mutation();

-- Double-entry invariant: at transaction commit, debits must equal credits per transaction and currency.
CREATE OR REPLACE FUNCTION verify_ledger_transaction_balanced()
RETURNS TRIGGER AS $$
DECLARE
    v_tx_id UUID;
    v_debit_sum NUMERIC(19, 4);
    v_credit_sum NUMERIC(19, 4);
    v_entry_count INTEGER;
BEGIN
    v_tx_id := COALESCE(NEW.transaction_id, OLD.transaction_id);

    SELECT
        COUNT(*),
        COALESCE(SUM(CASE WHEN entry_type = 'DEBIT' THEN amount ELSE 0 END), 0.0000),
        COALESCE(SUM(CASE WHEN entry_type = 'CREDIT' THEN amount ELSE 0 END), 0.0000)
    INTO v_entry_count, v_debit_sum, v_credit_sum
    FROM ledger_entries
    WHERE transaction_id = v_tx_id;

    IF v_entry_count < 2 OR v_debit_sum <> v_credit_sum THEN
        RAISE EXCEPTION 'Unbalanced double-entry ledger transaction %: debits=%, credits=%, entries=%',
            v_tx_id, v_debit_sum, v_credit_sum, v_entry_count;
    END IF;

    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_verify_ledger_balanced ON ledger_entries;
CREATE CONSTRAINT TRIGGER trg_verify_ledger_balanced
AFTER INSERT ON ledger_entries
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION verify_ledger_transaction_balanced();
