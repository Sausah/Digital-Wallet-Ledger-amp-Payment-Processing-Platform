# FinCore Setup & Operations Guide

## 1. Prerequisites

- **Node.js** `>= 20.x` and **npm** `>= 10.x`
- **Python** `>= 3.11` with `pip` and `pytest`
- **Docker** and **Docker Compose v2** (recommended for PostgreSQL 16 + `pgvector` and Redis 7)

## 2. Environment Configuration

Copy the template file and customize secrets locally:

```bash
cp .env.example .env
```

Key environment variable groups:
- **Database**: `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `DATABASE_URL`
- **Redis**: `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`, `REDIS_URL`
- **Express API**: `API_PORT`, `API_VERSION`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `WEBHOOK_SIGNING_SECRET`, `INTERNAL_SERVICE_TOKEN`
- **Next.js Frontend**: `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_APP_NAME`
- **FastAPI Risk & AI**: `RISK_AI_PORT`, `AI_PROVIDER` (`mock` or `openai_compatible`), `AI_MODEL_NAME`, `AI_API_BASE_URL`, `AI_API_KEY`, `AI_PROMPT_VERSION`

## 3. Starting Infrastructure & Services

### Option A: Full Stack with Docker Compose

```bash
docker compose up -d --build
```

### Option B: Local Development Processes (PostgreSQL & Redis in Docker)

```bash
# 1. Start PostgreSQL (pgvector) and Redis
docker compose up -d postgres redis

# 2. Install Node workspace dependencies
npm install

# 3. Apply database migrations and synthetic system seeds
npm run db:migrate
npm run db:seed

# 4. Install Python dependencies for Risk & AI service
python -m venv apps/risk-ai-service/.venv
# Windows PowerShell: .\apps\risk-ai-service\.venv\Scripts\Activate.ps1
# Linux/macOS: source apps/risk-ai-service/.venv/bin/activate
pip install -r apps/risk-ai-service/requirements.txt

# 5. Start services (in separate terminals, Phase 2+ once service entrypoints are implemented)
npm run dev:api
npm run dev:worker
npm run dev:web
uvicorn app.main:app --app-dir apps/risk-ai-service --reload --port 8000
```

## 4. Database Backup & Restore

```bash
export DATABASE_URL="postgresql://fincore_app:change_me_postgres_password@localhost:5432/fincore_db"
bash db/scripts/backup.sh
bash db/scripts/restore.sh ./backups/fincore_<timestamp>.dump
```
