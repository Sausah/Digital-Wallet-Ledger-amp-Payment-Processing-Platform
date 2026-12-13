# FinCore Database ER Diagram & Schema Reference

All tables are defined in versioned SQL migrations under `db/migrations/`.

## Entity-Relationship Diagram

```mermaid
erDiagram
    users ||--o| user_profiles : has
    users ||--o{ refresh_tokens : holds
    users ||--o{ sensitive_action_tokens : requests
    users ||--o{ wallets : owns
    users ||--o{ beneficiaries : manages
    users ||--o{ notifications : receives
    users ||--o{ ai_conversations : starts
    users ||--o{ audit_logs : performs

    wallets ||--o{ ledger_entries : records
    wallets ||--o{ transfers : sends_or_receives
    wallets ||--o{ payment_intents : participates_in
    wallets ||--o{ risk_alerts : triggers

    ledger_transactions ||--|{ ledger_entries : contains
    ledger_transactions ||--o| transfers : backs
    ledger_transactions ||--o| payment_intents : settles
    ledger_transactions ||--o{ refunds_reversals : reversed_by
    ledger_transactions ||--o{ disputes : disputed_in
    ledger_transactions ||--o{ reconciliation_items : reconciled_in

    reconciliation_runs ||--|{ reconciliation_items : produces
    ai_conversations ||--|{ ai_messages : contains
    ai_messages ||--o{ ai_feedback : rated_by
    prompt_versions ||--o{ ai_conversations : configures

    agent_workflows ||--|{ agent_checkpoints : snapshots
    agent_workflows ||--o{ agent_approvals : requires
```

## Migration Inventory

| Migration File | Scope | Key Guarantees |
| --- | --- | --- |
| `001_init_extensions_and_auth.sql` | `pgcrypto`, `vector`, `schema_migrations`, `users`, `user_profiles`, `refresh_tokens`, `sensitive_action_tokens` | 5-role CHECK constraint, refresh token family tracking |
| `002_wallets_beneficiaries_and_ledger.sql` | `wallets`, `beneficiaries`, `ledger_transactions`, `ledger_entries` | `NUMERIC(19,4)`, non-negative customer balance constraint, immutable ledger trigger, deferred balanced double-entry trigger |
| `003_transfers_payments_and_reconciliation.sql` | `idempotency_keys`, `transfers`, `payment_intents`, `refunds_reversals`, `disputes`, `reconciliation_runs`, `reconciliation_items` | Unique `(actor_user_id, scope, idempotency_key)`, strict state machine CHECKs |
| `004_webhooks_notifications_and_risk.sql` | `webhook_events`, `notifications`, `risk_alerts` | Unique `(provider, external_event_id)` for duplicate webhook prevention |
| `005_ai_rag_agents_and_audit.sql` | `prompt_versions`, `knowledge_documents`, `ai_conversations`, `ai_messages`, `ai_feedback`, `agent_workflows`, `agent_checkpoints`, `agent_approvals`, `audit_logs` | `vector(1536)` embeddings, tenant isolation metadata, immutable `audit_logs` trigger |
