# FinCore — Simulated FinTech Wallet, Ledger & Agentic Operations Platform

FinCore is a simulated digital wallet, double-entry accounting ledger, payment processing, risk analytics, and agentic AI operations platform built with strict financial correctness and security controls.

> **Disclaimer**: FinCore uses **100% synthetic financial data**. It never processes real money or collects real banking credentials.

## Technology Stack

- **Frontend (`apps/web`)**: Next.js App Router, React, TypeScript, Tailwind CSS, TanStack Query, Zod
- **Core Backend (`apps/api`)**: Node.js, Express.js, TypeScript, BullMQ, Zod, Pino, Swagger/OpenAPI
- **Risk & AI Service (`apps/risk-ai-service`)**: Python 3, FastAPI, Pydantic, `decimal.Decimal`, LangGraph-compatible orchestrator, `pgvector`
- **Database & Cache**: PostgreSQL 16 with `pgvector`, Redis 7
- **Shared Contracts (`packages/shared-types`)**: Shared RBAC roles, Zod schemas, monetary regex, error envelope types
- **Testing & CI**: Vitest, Supertest, React Testing Library, Playwright, `pytest`, `HTTPX`, GitHub Actions

## Quick Start

```bash
cp .env.example .env
docker compose up -d --build
docker compose exec api npm run db:migrate
docker compose exec api npm run db:seed
```

## Documentation & Assessment Evidence

- [System Architecture & Diagrams](docs/architecture/ARCHITECTURE.md)
- [Database ER Diagram & Schema](docs/architecture/ER_DIAGRAM.md)
- [Setup & Operations Guide](docs/setup/SETUP.md)
- [Deployment, Monitoring & Disaster Recovery Runbook](docs/operations/DEPLOYMENT_AND_RECOVERY.md)
- [OpenAPI 3.1 Specification](docs/api/openapi.yaml)
- [Postman v2.1 Collection](docs/api/FinCore.postman_collection.json)
- [15-Assessment Tracker](docs/assessments/ASSESSMENT_TRACKER.md)
- [Requirement-to-Code Mapping](docs/assessments/REQUIREMENT_TO_CODE_MAPPING.md)
- [Automated Test Execution Report](docs/assessments/TEST_EXECUTION_REPORT.md)
- [Demonstration & Screenshot Guide](docs/assessments/DEMONSTRATION_GUIDE.md)
- [Known Limitations](docs/assessments/KNOWN_LIMITATIONS.md)
