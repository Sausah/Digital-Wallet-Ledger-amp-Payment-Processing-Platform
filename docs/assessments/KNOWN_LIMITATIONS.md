# FinCore Known Limitations & Simulation Boundaries

1. **100% Synthetic Data & Simulated External Rail**:
   - FinCore never connects to live banking networks, card processors, ACH/FedNow rails, or real identity/KYC bureaus. Deposits, withdrawals, payouts, and gateway webhooks (`FINCORE_SIM_GATEWAY`) are deterministic simulations.
2. **Simulated MFA (TOTP)**:
   - MFA secrets (`mfa_secret_sim`) generate deterministic 6-digit codes; when `NODE_ENV !== 'production'`, a `simulatedMfaCodeHint` is returned in API responses so automated tests and local evaluators can verify MFA flows without an authenticator app.
3. **In-Memory Test Repositories vs. Live PostgreSQL/Redis**:
   - Production entrypoints (`apps/api/src/index.ts`, `apps/api/src/worker.ts`) persist exclusively to PostgreSQL (`pgvector`, `NUMERIC(19,4)`, `FOR UPDATE` locks, BullMQ on Redis).
   - Because the build/test sandbox environment lacks installed `docker`, `psql`, and `redis-server` binaries, automated Vitest + Supertest suites run against explicit in-memory repository implementations (`InMemoryAuthRepository`, `InMemoryLedgerRepository`, `InMemoryOperationsRepository`, `InMemoryRiskRepository`, `InMemoryAiRepository`, `InMemoryWebhooksRepository`, `InMemoryNotificationsRepository`) and `InProcessJobDispatcher`, while PostgreSQL SQL schemas and triggers are validated structurally in Python tests and configured for live execution in GitHub Actions (`postgres-migrations-and-recovery`).
4. **Python Vector Store & LangGraph Parity**:
   - `VectorKnowledgeStore` in `apps/risk-ai-service/app/ai/rag.py` provides in-memory cosine similarity + tenant/RBAC filtering matching the `knowledge_documents` (`vector(1536)`) schema, paired with `MockLlmProvider` (`AI_PROVIDER=mock`) and `OpenAICompatibleProvider`.
   - `AgentWorkflowOrchestrator` in `apps/risk-ai-service/app/agent/workflow.py` implements LangGraph-compatible stateful DAG execution with checkpoints, retries, and HITL pauses directly so it executes cleanly in Python environments without requiring the `langgraph` package locally (`langgraph>=0.2.70` is declared in `requirements.txt` for container builds).
5. **Headless Sandbox Verification Scope**:
   - Playwright E2E discovery (`playwright test --list`) and Next.js production builds (`next build`) were verified; live browser E2E execution and `docker compose up --build` require running in an environment with Docker Engine and Chromium installed.
