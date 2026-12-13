import jwt from "jsonwebtoken";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { loadEnv } from "../src/config/env";
import { createLogger } from "../src/core/logger";
import { InMemoryAuthRepository } from "../src/modules/auth/in-memory-auth.repository";
import { InMemoryLedgerRepository } from "../src/modules/ledger/in-memory-ledger.repository";
import { InMemoryOperationsRepository } from "../src/modules/operations/in-memory-operations.repository";
import { signWebhookPayload } from "../src/modules/webhooks/webhooks.service";

const TEST_WEBHOOK_SECRET = "sec_test_webhook_secret_123456";

function buildTestApp(overrides: Record<string, string> = {}) {
  const env = loadEnv({
    ...process.env,
    NODE_ENV: "test",
    JWT_ACCESS_SECRET: "test_access_secret_at_least_32_characters_long",
    JWT_REFRESH_SECRET: "test_refresh_secret_at_least_32_characters_long",
    WEBHOOK_SIGNING_SECRET: TEST_WEBHOOK_SECRET,
    ...overrides,
  });
  const authRepo = new InMemoryAuthRepository();
  const ledgerRepo = new InMemoryLedgerRepository(authRepo);
  const opsRepo = new InMemoryOperationsRepository();
  const app = createApp({
    env,
    logger: createLogger("silent"),
    authRepo,
    ledgerRepo,
    opsRepo,
    checkDatabaseReady: async () => true,
    checkRedisReady: async () => true,
  });
  return { app, env };
}

describe("FinCore Phase 8: Security Validation & Concurrency Stress Suite", () => {
  let app: ReturnType<typeof buildTestApp>["app"];

  beforeEach(() => {
    app = buildTestApp().app;
  });

  it("prevents overdraft races under 10 concurrent withdrawals and preserves bidirectional transfer conservation", async () => {
    const alice = await request(app).post("/api/v1/auth/register").send({
      email: "conc-alice@fincore.sim",
      password: "Password123!",
      fullName: "Concurrency Alice",
    });
    const bob = await request(app).post("/api/v1/auth/register").send({
      email: "conc-bob@fincore.sim",
      password: "Password123!",
      fullName: "Concurrency Bob",
    });

    const wAlice = await request(app)
      .post("/api/v1/wallets")
      .set("Authorization", `Bearer ${alice.body.accessToken}`)
      .send({ currency: "USD" });
    const wBob = await request(app)
      .post("/api/v1/wallets")
      .set("Authorization", `Bearer ${bob.body.accessToken}`)
      .send({ currency: "USD" });

    const aliceWalletId = wAlice.body.wallet.id as string;
    const bobWalletId = wBob.body.wallet.id as string;

    await request(app)
      .post(`/api/v1/wallets/${aliceWalletId}/deposit`)
      .set("Authorization", `Bearer ${alice.body.accessToken}`)
      .set("Idempotency-Key", "conc-seed-alice")
      .send({ amount: "100.00" });

    // Fire 10 simultaneous $25 withdrawals against a $100 wallet
    const withdrawCalls = Array.from({ length: 10 }, (_, idx) =>
      request(app)
        .post(`/api/v1/wallets/${aliceWalletId}/withdraw`)
        .set("Authorization", `Bearer ${alice.body.accessToken}`)
        .set("Idempotency-Key", `conc-wdr-${idx}-key`)
        .send({ amount: "25.00" })
    );
    const results = await Promise.all(withdrawCalls);
    const successes = results.filter((r) => r.status === 201);
    const failures = results.filter((r) => r.status === 422);

    expect(successes).toHaveLength(4);
    expect(failures).toHaveLength(6);
    for (const fail of failures) {
      expect(fail.body.error.code).toBe("INSUFFICIENT_FUNDS");
    }

    const aliceAfterWdr = await request(app)
      .get(`/api/v1/wallets/${aliceWalletId}`)
      .set("Authorization", `Bearer ${alice.body.accessToken}`);
    expect(aliceAfterWdr.body.wallet.balance).toBe("0.0000");

    // Re-fund Alice $100 and Bob $100, then run 10 bidirectional concurrent transfers
    await request(app)
      .post(`/api/v1/wallets/${aliceWalletId}/deposit`)
      .set("Authorization", `Bearer ${alice.body.accessToken}`)
      .set("Idempotency-Key", "conc-seed-alice-2")
      .send({ amount: "100.00" });
    await request(app)
      .post(`/api/v1/wallets/${bobWalletId}/deposit`)
      .set("Authorization", `Bearer ${bob.body.accessToken}`)
      .set("Idempotency-Key", "conc-seed-bob-2")
      .send({ amount: "100.00" });

    const bidirectional = [
      ...Array.from({ length: 5 }, (_, i) =>
        request(app)
          .post("/api/v1/transfers")
          .set("Authorization", `Bearer ${alice.body.accessToken}`)
          .set("Idempotency-Key", `bi-a2b-${i}-key`)
          .send({ senderWalletId: aliceWalletId, receiverWalletId: bobWalletId, amount: "10.00" })
      ),
      ...Array.from({ length: 5 }, (_, i) =>
        request(app)
          .post("/api/v1/transfers")
          .set("Authorization", `Bearer ${bob.body.accessToken}`)
          .set("Idempotency-Key", `bi-b2a-${i}-key`)
          .send({ senderWalletId: bobWalletId, receiverWalletId: aliceWalletId, amount: "10.00" })
      ),
    ];
    const biRes = await Promise.all(bidirectional);
    for (const r of biRes) {
      expect(r.status).toBe(201);
    }

    const finalA = await request(app)
      .get(`/api/v1/wallets/${aliceWalletId}`)
      .set("Authorization", `Bearer ${alice.body.accessToken}`);
    const finalB = await request(app)
      .get(`/api/v1/wallets/${bobWalletId}`)
      .set("Authorization", `Bearer ${bob.body.accessToken}`);

    expect(finalA.body.wallet.balance).toBe("100.0000");
    expect(finalB.body.wallet.balance).toBe("100.0000");
  });

  it("sets Helmet security headers, rejects tampered JWTs, and enforces BOLA/RBAC isolation across modules", async () => {
    const resHealth = await request(app).get("/api/v1/health");
    expect(resHealth.headers["x-content-type-options"]).toBe("nosniff");
    expect(resHealth.headers["x-powered-by"]).toBeUndefined();

    // Tampered JWT signed with wrong secret
    const forgedJwt = jwt.sign(
      { sub: "00000000-0000-4000-8000-000000000001", email: "evil@fincore.sim", role: "PLATFORM_ADMIN", type: "access" },
      "wrong_secret_key_forged"
    );
    const forgedAttempt = await request(app)
      .get("/api/v1/users")
      .set("Authorization", `Bearer ${forgedJwt}`);
    expect(forgedAttempt.status).toBe(401);
    expect(forgedAttempt.body.error.code).toBe("INVALID_ACCESS_TOKEN");
    expect(forgedAttempt.body.error.correlationId).toBeTruthy();

    // Register two customers and test cross-tenant BOLA + RBAC privilege boundaries
    const custA = await request(app).post("/api/v1/auth/register").send({
      email: "sec-a@fincore.sim",
      password: "Password123!",
      fullName: "Sec A",
    });
    const custB = await request(app).post("/api/v1/auth/register").send({
      email: "sec-b@fincore.sim",
      password: "Password123!",
      fullName: "Sec B",
    });

    const wA = await request(app)
      .post("/api/v1/wallets")
      .set("Authorization", `Bearer ${custA.body.accessToken}`)
      .send({ currency: "USD" });
    const benA = await request(app)
      .post("/api/v1/beneficiaries")
      .set("Authorization", `Bearer ${custA.body.accessToken}`)
      .send({
        nickname: "BenA",
        recipientName: "Sec A",
        accountIdentifier: "ACCT-A-1",
        currency: "USD",
      });

    // Customer B cannot read A's statement, entries, or delete A's beneficiary
    expect(
      (
        await request(app)
          .get(`/api/v1/statements/wallets/${wA.body.wallet.id}`)
          .set("Authorization", `Bearer ${custB.body.accessToken}`)
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .get(`/api/v1/wallets/${wA.body.wallet.id}/entries`)
          .set("Authorization", `Bearer ${custB.body.accessToken}`)
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .delete(`/api/v1/beneficiaries/${benA.body.beneficiary.id}`)
          .set("Authorization", `Bearer ${custB.body.accessToken}`)
      ).status
    ).toBe(403);

    // Customer A cannot access staff/admin routes
    for (const path of [
      "/api/v1/audit-logs",
      "/api/v1/risk/alerts",
      "/api/v1/reconciliation/runs",
      "/api/v1/ledger/trial-balance",
      "/api/v1/webhooks/events",
    ]) {
      const r = await request(app)
        .get(path)
        .set("Authorization", `Bearer ${custA.body.accessToken}`);
      expect(r.status).toBe(403);
    }
  });

  it("rejects stale webhook signatures (anti-replay) and enforces auth rate limiting", async () => {
    const stalePayload = JSON.stringify({
      provider: "FINCORE_SIM_GATEWAY",
      externalEventId: "evt_stale_001",
      eventType: "payout.completed",
    });
    const staleTs = Math.floor(Date.now() / 1000) - 600; // 10 minutes old (>300s limit)
    const staleSig = signWebhookPayload(stalePayload, TEST_WEBHOOK_SECRET, staleTs);

    const staleRes = await request(app)
      .post("/api/v1/webhooks/ingest")
      .set("Content-Type", "application/json")
      .set("X-FinCore-Signature", staleSig)
      .send(stalePayload);
    expect(staleRes.status).toBe(401);
    expect(staleRes.body.error.code).toBe("INVALID_WEBHOOK_SIGNATURE");

    // Rate limiting check in non-test mode
    const rateLimitedApp = buildTestApp({
      NODE_ENV: "development",
      AUTH_RATE_LIMIT_MAX: "2",
      RATE_LIMIT_MAX_REQUESTS: "50",
    }).app;

    await request(rateLimitedApp).post("/api/v1/auth/login").send({
      email: "none@fincore.sim",
      password: "Password123!",
    });
    await request(rateLimitedApp).post("/api/v1/auth/login").send({
      email: "none@fincore.sim",
      password: "Password123!",
    });
    const third = await request(rateLimitedApp).post("/api/v1/auth/login").send({
      email: "none@fincore.sim",
      password: "Password123!",
    });
    expect(third.status).toBe(429);
    expect(third.body.error.code).toBe("AUTH_RATE_LIMIT_EXCEEDED");
  });
});
