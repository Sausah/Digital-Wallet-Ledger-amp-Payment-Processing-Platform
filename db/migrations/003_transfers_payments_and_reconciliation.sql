-- Migration 003: Idempotency, Transfers, Payment Intents, Refunds, Reversals, Disputes & Reconciliation

CREATE TABLE IF NOT EXISTS idempotency_keys (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scope VARCHAR(64) NOT NULL,
    idempotency_key VARCHAR(128) NOT NULL,
    request_hash VARCHAR(128) NOT NULL,
    response_status INTEGER,
    response_body_json JSONB,
    locked_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (actor_user_id, scope, idempotency_key)
);

CREATE TABLE IF NOT EXISTS transfers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sender_wallet_id UUID NOT NULL REFERENCES wallets(id) ON DELETE RESTRICT,
    receiver_wallet_id UUID NOT NULL REFERENCES wallets(id) ON DELETE RESTRICT,
    beneficiary_id UUID REFERENCES beneficiaries(id) ON DELETE SET NULL,
    amount NUMERIC(19, 4) NOT NULL CHECK (amount > 0.0000),
    currency CHAR(3) NOT NULL CHECK (currency IN ('USD', 'EUR', 'GBP')),
    status VARCHAR(24) NOT NULL DEFAULT 'INITIATED' CHECK (
        status IN ('INITIATED', 'PROCESSING', 'COMPLETED', 'FAILED', 'REVERSED')
    ),
    ledger_transaction_id UUID REFERENCES ledger_transactions(id) ON DELETE RESTRICT,
    idempotency_key VARCHAR(128) NOT NULL,
    initiated_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    failure_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (sender_wallet_id <> receiver_wallet_id)
);

CREATE INDEX IF NOT EXISTS idx_transfers_sender ON transfers(sender_wallet_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transfers_receiver ON transfers(receiver_wallet_id, created_at DESC);

CREATE TABLE IF NOT EXISTS payment_intents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    merchant_wallet_id UUID NOT NULL REFERENCES wallets(id) ON DELETE RESTRICT,
    customer_wallet_id UUID REFERENCES wallets(id) ON DELETE RESTRICT,
    amount NUMERIC(19, 4) NOT NULL CHECK (amount > 0.0000),
    currency CHAR(3) NOT NULL CHECK (currency IN ('USD', 'EUR', 'GBP')),
    status VARCHAR(24) NOT NULL DEFAULT 'CREATED' CHECK (
        status IN (
            'CREATED',
            'REQUIRES_ACTION',
            'AUTHORIZED',
            'CAPTURED',
            'CANCELLED',
            'REFUNDED',
            'FAILED'
        )
    ),
    capture_method VARCHAR(16) NOT NULL DEFAULT 'AUTOMATIC' CHECK (
        capture_method IN ('AUTOMATIC', 'MANUAL')
    ),
    idempotency_key VARCHAR(128) NOT NULL,
    ledger_transaction_id UUID REFERENCES ledger_transactions(id) ON DELETE RESTRICT,
    description TEXT NOT NULL DEFAULT '',
    metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    authorized_at TIMESTAMPTZ,
    captured_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payment_intents_merchant ON payment_intents(merchant_wallet_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_intents_customer ON payment_intents(customer_wallet_id, created_at DESC);

CREATE TABLE IF NOT EXISTS refunds_reversals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kind VARCHAR(16) NOT NULL CHECK (kind IN ('REFUND', 'REVERSAL')),
    original_transaction_id UUID NOT NULL REFERENCES ledger_transactions(id) ON DELETE RESTRICT,
    original_payment_intent_id UUID REFERENCES payment_intents(id) ON DELETE RESTRICT,
    reversal_transaction_id UUID REFERENCES ledger_transactions(id) ON DELETE RESTRICT,
    amount NUMERIC(19, 4) NOT NULL CHECK (amount > 0.0000),
    currency CHAR(3) NOT NULL CHECK (currency IN ('USD', 'EUR', 'GBP')),
    reason TEXT NOT NULL,
    status VARCHAR(24) NOT NULL DEFAULT 'PENDING' CHECK (
        status IN ('PENDING', 'COMPLETED', 'REJECTED')
    ),
    initiated_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    approved_by_user_id UUID REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS disputes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    transaction_id UUID NOT NULL REFERENCES ledger_transactions(id) ON DELETE RESTRICT,
    payment_intent_id UUID REFERENCES payment_intents(id) ON DELETE RESTRICT,
    opened_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    assigned_to_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    reason_code VARCHAR(48) NOT NULL,
    evidence_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    status VARCHAR(24) NOT NULL DEFAULT 'OPEN' CHECK (
        status IN ('OPEN', 'UNDER_REVIEW', 'RESOLVED_WON', 'RESOLVED_LOST', 'CLOSED')
    ),
    resolution_notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS reconciliation_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_date DATE NOT NULL,
    source_name VARCHAR(64) NOT NULL,
    total_records INTEGER NOT NULL DEFAULT 0,
    matched_count INTEGER NOT NULL DEFAULT 0,
    discrepancy_count INTEGER NOT NULL DEFAULT 0,
    status VARCHAR(24) NOT NULL DEFAULT 'RUNNING' CHECK (
        status IN ('RUNNING', 'COMPLETED', 'FAILED')
    ),
    summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    started_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS reconciliation_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id UUID NOT NULL REFERENCES reconciliation_runs(id) ON DELETE CASCADE,
    ledger_transaction_id UUID REFERENCES ledger_transactions(id) ON DELETE SET NULL,
    external_reference VARCHAR(128),
    ledger_amount NUMERIC(19, 4),
    external_amount NUMERIC(19, 4),
    discrepancy_type VARCHAR(32) NOT NULL CHECK (
        discrepancy_type IN ('NONE', 'AMOUNT_MISMATCH', 'MISSING_EXTERNAL', 'MISSING_LEDGER')
    ),
    status VARCHAR(24) NOT NULL DEFAULT 'MATCHED' CHECK (
        status IN ('MATCHED', 'UNRESOLVED', 'RESOLVED')
    ),
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
