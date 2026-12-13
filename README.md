# FinCore — Simulated FinTech Wallet, Ledger & Agentic Operations Platform

FinCore is a simulated digital wallet, double-entry accounting ledger, payment processing, risk analytics, and agentic AI operations platform built with strict financial correctness and security controls.

> **Disclaimer**: FinCore uses **100% synthetic financial data**. It never processes real money or collects real banking credentials.

## Technology Stack

- **Frontend (`apps/web`)**: Next.js App Router, React, TypeScript, Tailwind CSS, TanStack Query, Zod
- **Core Backend (`apps/api`)**: Node.js, Express.js, TypeScript, BullMQ, Zod, Pino, Swagger/OpenAPI
- **Risk & AI Service (`apps/risk-ai-service`)**: Python 3, FastAPI, Pydantic, `decimal.Decimal`, LangGraph, `pgvector`
- **Database & Cache**: PostgreSQL 16 with `pgvector`, Redis 7
- **Shared Contracts (`packages/shared-types`)**: Shared RBAC roles, Zod schemas, monetary regex, error envelope types
- **Testing & CI**: Vitest, Supertest, React Testing Library, Playwright, `pytest`, `HTTPX`, GitHub Actions

## Documentation

- [System Architecture](docs/architecture/ARCHITECTURE.md)
- [Database ER Diagram & Schema](docs/architecture/ER_DIAGRAM.md)
- [Setup & Operations Guide](docs/setup/SETUP.md)
- [15-Assessment Tracker](docs/assessments/ASSESSMENT_TRACKER.md)
- [OpenAPI Specification](docs/api/openapi.yaml)
