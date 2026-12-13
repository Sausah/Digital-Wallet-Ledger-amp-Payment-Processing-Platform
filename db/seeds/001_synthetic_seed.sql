-- Synthetic Seed 001: System Treasury/Clearing Wallets & Baseline Prompt/Policy Records
-- Uses 100% synthetic identifiers and values.

INSERT INTO wallets (id, owner_user_id, account_number, wallet_type, currency, status, cached_balance)
VALUES
    ('00000000-0000-4000-8000-000000000101', NULL, 'SYS-CLR-USD-0001', 'SYSTEM_CLEARING', 'USD', 'ACTIVE', 0.0000),
    ('00000000-0000-4000-8000-000000000102', NULL, 'SYS-FEE-USD-0001', 'SYSTEM_FEES', 'USD', 'ACTIVE', 0.0000),
    ('00000000-0000-4000-8000-000000000103', NULL, 'SYS-ESC-USD-0001', 'SYSTEM_ESCROW', 'USD', 'ACTIVE', 0.0000),
    ('00000000-0000-4000-8000-000000000104', NULL, 'SYS-RES-USD-0001', 'SYSTEM_RESERVE', 'USD', 'ACTIVE', 1000000.0000),
    ('00000000-0000-4000-8000-000000000201', NULL, 'SYS-CLR-EUR-0001', 'SYSTEM_CLEARING', 'EUR', 'ACTIVE', 0.0000),
    ('00000000-0000-4000-8000-000000000301', NULL, 'SYS-CLR-GBP-0001', 'SYSTEM_CLEARING', 'GBP', 'ACTIVE', 0.0000)
ON CONFLICT (account_number) DO NOTHING;

INSERT INTO prompt_versions (prompt_key, version, system_template, model_constraints_json, is_active)
VALUES (
    'financial_assistant_core',
    'v1.0.0',
    'You are the FinCore Financial Assistant. Answer ONLY using authorized FinCore records provided in context. Cite record IDs as evidence. Never execute transfers, refunds, or irreversible actions directly.',
    '{"temperature": 0.1, "max_tokens": 1024, "require_evidence_refs": true}'::jsonb,
    TRUE
)
ON CONFLICT (prompt_key, version) DO NOTHING;

INSERT INTO knowledge_documents (doc_type, owner_user_id, tenant_scope, title, content, metadata_json)
VALUES (
    'LEDGER_GUIDE',
    NULL,
    'GLOBAL',
    'FinCore Double-Entry Accounting & Reversal Policy',
    'All FinCore monetary movements are recorded as balanced double-entry ledger transactions using NUMERIC(19,4) precision. Posted ledger entries are immutable; corrections occur via atomic offsetting reversal transactions.',
    '{"source": "policy_v1", "synthetic": true}'::jsonb
)
ON CONFLICT DO NOTHING;
