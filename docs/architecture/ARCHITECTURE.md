# FinCore System Architecture

> **Simulation Notice**: FinCore is an educational and assessment-grade simulated digital wallet, double-entry ledger, and payment processing platform. It uses 100% synthetic financial data and never processes real money or real banking credentials.

## 1. High-Level Component Architecture

```mermaid
flowchart TB
    User["User Browser (Customer / Support / Ops / Finance / Admin)"]
    Web["Next.js App Router (apps/web :3000)\nReact + TypeScript + Tailwind + TanStack Query + Zod"]
    API["Express REST API (apps/api :4000)\nRBAC, Idempotency, Double-Entry Ledger, Webhooks"]
    Worker["BullMQ Background Worker (apps/api)\nAsync Webhooks, Reconciliation, Notifications"]
    RiskAI["FastAPI Risk & AI Service (apps/risk-ai-service :8000)\nDecimal Analytics, pgvector RAG, LangGraph Agent"]
    PG["PostgreSQL 16 + pgvector (:5432)\nACID Ledger, NUMERIC(19,4), Embeddings, Audit Logs"]
    Redis["Redis 7 (:6379)\nBullMQ Queues, Rate Limits"]
    LLM["LLM Provider Interface\nDeterministic Mock | OpenAI-Compatible"]

    User --> Web
    Web -->|HTTPS / JSON + JWT| API
    API -->|SQL / Transactions| PG
    API -->|Enqueue Jobs / Rate Limit| Redis
    Redis --> Worker
    Worker -->|SQL Updates| PG
    API -->|Internal Bearer Token| RiskAI
    RiskAI -->|pgvector / Checkpoints| PG
    RiskAI --> LLM
```

## 2. Core Architectural Decisions

1. **Monorepo with Shared Contract Types (`packages/shared-types`)**:
   - Single repository using npm workspaces for `apps/web`, `apps/api`, and `packages/shared-types`, alongside `apps/risk-ai-service` (Python 3 FastAPI).
   - Shared Zod validation schemas, role constants (`CUSTOMER`, `SUPPORT_AGENT`, `OPERATIONS_ANALYST`, `FINANCE_ADMIN`, `PLATFORM_ADMIN`), error envelope types, and exact decimal string regex prevent contract drift.
2. **Strict Financial Precision & Ledger Immutability**:
   - All monetary values in PostgreSQL use `NUMERIC(19, 4)`; Python uses `decimal.Decimal`; TypeScript/JSON APIs transport money as validated decimal strings rather than IEEE-754 floats.
   - `ledger_entries` is append-only (enforced via PostgreSQL `BEFORE UPDATE OR DELETE` trigger).
   - Double-entry balance (`SUM(DEBIT) == SUM(CREDIT)` and `COUNT >= 2`) is enforced both in the service layer and at PostgreSQL commit time via a `DEFERRABLE INITIALLY DEFERRED` constraint trigger.
   - Wallet mutations lock participating wallet rows in deterministic UUID order (`SELECT ... FROM wallets WHERE id = ANY($1) ORDER BY id FOR UPDATE`) to eliminate deadlocks during concurrent transfers.
3. **Polyglot Service Split (Express Core Ledger + FastAPI Risk & AI)**:
   - `apps/api` owns authentication, RBAC, resource-level authorization, transactional ledger/wallet mutations, payment intents, reconciliation, webhooks, and BullMQ orchestration.
   - `apps/risk-ai-service` owns Python `Decimal` financial analytics, anomaly/velocity risk scoring, `pgvector` semantic retrieval, prompt versioning, and LangGraph stateful agent orchestration.
4. **Human-in-the-Loop AI Safety**:
   - AI assistants are read-only with RBAC/tenant-scoped retrieval and mandatory evidence citations.
   - Agentic operations workflows pause at an `AWAITING_APPROVAL` checkpoint (`agent_approvals` + `agent_checkpoints`) before any consequential or financial state change is executed by authorized backend endpoints.
   - A deterministic mock LLM provider (`AI_PROVIDER=mock`) enables reproducible CI/CD testing without external API keys.
5. **Security-by-Default**:
   - Rotating refresh token families with reuse revocation, short-lived JWT access tokens, simulated MFA, sensitive-action re-authentication tokens, HMAC webhook signature verification, correlation IDs, structured Pino logging, and append-only `audit_logs`.

## 3. Agentic Operations Workflow (Human-in-the-Loop)

```mermaid
sequenceDiagram
    participant U as Authorized Staff / User
    participant API as Express API
    participant AI as FastAPI LangGraph Agent
    participant DB as PostgreSQL

    U->>API: Submit operational request
    API->>AI: Invoke workflow with RBAC & user context
    AI->>DB: Save checkpoint (UNDERSTAND -> CHECK_PERMS -> RETRIEVE)
    AI->>AI: Validate proposed action against tool allowlist & schemas
    AI->>DB: Persist agent_approvals (PENDING) & status AWAITING_APPROVAL
    AI-->>API: Return proposed action + risk summary
    API-->>U: Present approval card
    U->>API: Approve / Reject (with sensitive-action re-auth)
    API->>DB: Record decision + audit_logs
    API->>AI: Resume workflow from checkpoint
    AI-->>API: Finalize state & evidence
```
