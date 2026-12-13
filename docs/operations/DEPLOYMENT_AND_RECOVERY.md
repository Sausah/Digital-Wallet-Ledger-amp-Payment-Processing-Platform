# FinCore Deployment, Monitoring & Disaster Recovery Runbook

## 1. Containerized Deployment (`docker-compose.yml`)

All application images (`api`, `worker`, `risk-ai-service`, `web`) run as non-root `fincore` users with `no-new-privileges:true` and container `HEALTHCHECK` probes.

```bash
# 1. Configure environment secrets (never commit .env)
cp .env.example .env

# 2. Build and start all services
docker compose up -d --build

# 3. Apply database migrations and synthetic treasury/prompt seeds
docker compose exec api npm run db:migrate
docker compose exec api npm run db:seed

# 4. Verify health and readiness
curl -fsS http://localhost:4000/api/v1/health
curl -fsS http://localhost:4000/api/v1/ready
curl -fsS http://localhost:8000/health
```

## 2. Monitoring & Observability

- **Structured Logging**: `apps/api` uses Pino structured JSON logging with `correlationId` (`X-Correlation-ID`) and automatic secret redaction (`authorization`, `x-reauth-token`, `password`, `refreshToken`, `accessToken`).
- **Health & Readiness**:
  - `GET /api/v1/health`: Express liveness check.
  - `GET /api/v1/ready`: Verifies live PostgreSQL (`SELECT 1`) and Redis (`PING`) connectivity (returns `503` if degraded).
  - `GET :8000/health` & `GET :8000/ready`: FastAPI Risk & AI probes.
- **Operational Metrics**:
  - `GET /api/v1/metrics`: Exposes uptime, total requests, 5xx count, average latency, and status code distribution.
  - `GET :8000/metrics`: Exposes active agent workflow count and registered prompt versions.

## 3. CI/CD & Security Scanning

- [ci.yml](../../.github/workflows/ci.yml): Runs Node workspace typechecks/tests/builds, Python `ruff` + `pytest`, live PostgreSQL migration + seed + backup/restore verification, and Docker multi-service image builds.
- [security.yml](../../.github/workflows/security.yml): Runs Gitleaks secret scanning, verifies `.env` is untracked, and audits Node/Python dependencies.

## 4. Database Backup & Disaster Recovery

### Creating a Backup

```bash
export DATABASE_URL="postgresql://fincore_app:<password>@localhost:5432/fincore_db"
bash db/scripts/backup.sh
```

### Restoring from Backup

```bash
# Stop write traffic (api & worker) before restore
docker compose stop api worker
bash db/scripts/restore.sh ./backups/fincore_<timestamp>.dump
docker compose start api worker
```

### Post-Restore Integrity Verification

1. Verify global ledger balance: `GET /api/v1/ledger/trial-balance` must return `allBalanced: true`.
2. Verify immutability triggers remain intact (`trg_ledger_entries_immutable`, `trg_verify_ledger_balanced`, `trg_audit_logs_immutable`).
3. Verify `/api/v1/ready` returns `200 ready`.
