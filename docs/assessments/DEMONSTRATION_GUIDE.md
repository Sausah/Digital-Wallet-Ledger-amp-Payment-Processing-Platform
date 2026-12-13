# FinCore Demonstration & Screenshot Capture Guide

## 1. Synthetic Demo Accounts (`npm run db:seed`)

After running `npm run db:migrate` and `npm run db:seed`, all 5 RBAC roles are seeded with synthetic accounts (password: `FinCoreSim123!`):

| Role | Synthetic Email | Primary Demo Capabilities |
| --- | --- | --- |
| `CUSTOMER` | `customer@fincore.sim` | Open wallets, simulated deposits/withdrawals, beneficiaries, transfers, payment checkout, disputes, AI assistant |
| `SUPPORT_AGENT` | `support@fincore.sim` | View user directory, review/resolve customer disputes, inspect risk alerts |
| `OPERATIONS_ANALYST` | `analyst@fincore.sim` | Run batch reconciliation, evaluate/triage risk alerts, initiate & approve agentic `FREEZE_WALLET` workflows |
| `FINANCE_ADMIN` | `finance@fincore.sim` | View global trial balance, issue refunds/reversals, trigger sandbox webhooks |
| `PLATFORM_ADMIN` | `admin@fincore.sim` | Assign user roles (`X-Reauth-Token`), inspect immutable audit logs, full operational access |

## 2. Live Stack Startup

```bash
cp .env.example .env
docker compose up -d --build
docker compose exec api npm run db:migrate
docker compose exec api npm run db:seed
```

Service URLs:
- **Web Portal**: `http://localhost:3000`
- **Express REST API**: `http://localhost:4000/api/v1`
- **Swagger UI**: `http://localhost:4000/api/v1/docs`
- **FastAPI Docs**: `http://localhost:8000/docs`

## 3. End-to-End Walkthrough & Screenshot Checklist

1. **Screenshot 1 — Auth & Simulated MFA (`/login`, `/profile`)**:
   - Sign in as `customer@fincore.sim`, go to `/profile`, re-authenticate with password to enable simulated MFA, sign out, and sign back in showing the 6-digit simulated TOTP challenge.
2. **Screenshot 2 — Multi-Currency Wallets & Double-Entry Ledger (`/wallets`, `/ledger`)**:
   - Open a `USD` wallet, submit a simulated deposit (`500.00`), then inspect `/ledger` to show balanced `DEBIT` (`SYS-CLR-USD-0001`) and `CREDIT` postings.
3. **Screenshot 3 — Transfers, Payment Intents & Financial Statement (`/transfers`, `/payments`)**:
   - Create a `MANUAL` payment intent, authorize from customer wallet (escrow hold in `SYSTEM_ESCROW`), capture to merchant wallet, and check the wallet's statement totals.
4. **Screenshot 4 — Risk Scoring & Reconciliation (`/risk`, `/reconciliation`)**:
   - Sign in as `analyst@fincore.sim`, run the Risk Scoring Simulator with `15000.00` and `txCountLastHour=16` to trigger a `CRITICAL` alert, then run batch reconciliation with a mismatched external record.
5. **Screenshot 5 — Grounded AI Assistant & Human-in-the-Loop Agent Approval (`/ai`)**:
   - Query the AI Assistant (`"Summarize my wallet balances and reversal policy"`) showing evidence citation chips and `+1`/`-1` feedback buttons.
   - Start a `FREEZE_WALLET` agent workflow, show it paused at `AWAITING_APPROVAL`, enter reviewer password for `X-Reauth-Token`, and click **Approve & Execute** to transition to `EXECUTED`.
6. **Screenshot 6 — Payment Sandbox Webhooks & Notifications (`/notifications`)**:
   - Dispatch a signed `payout.completed` webhook in `/notifications` and verify the resulting `IN_APP` notification and `webhook_events` log.
7. **Screenshot 7 — Playwright E2E Capture**:
   ```bash
   npx --workspace=@fincore/web playwright install chromium
   npx --workspace=@fincore/web playwright test
   ```
