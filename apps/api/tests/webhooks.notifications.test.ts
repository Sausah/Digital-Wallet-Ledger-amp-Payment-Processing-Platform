import bcrypt from "bcryptjs";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { loadEnv } from "../src/config/env";
import { createLogger } from "../src/core/logger";
import { InMemoryAuthRepository } from "../src/modules/auth/in-memory-auth.repository";
import { InMemoryLedgerRepository } from "../src/modules/ledger/in-memory-ledger.repository";
import { InMemoryOperationsRepository } from "../src/modules/operations/in-memory-operations.repository";
import { signWebhookPayload } from "../src/modules/webhooks/webhooks.service";

const TEST_WEBHOOK_SECRET = "test_webhook_hmac_secret_123456";

function buildTestApp() {
  const env = loadEnv({
    ...process.env,
    NODE_ENV: "test",
    JWT_ACCESS_SECRET: "test_access_secret_at_least_32_characters_long",
    JWT_REFRESH_SECRET: "test_refresh_secret_at_least_32_characters_long",
    WEBHOOK_SIGNING_SECRET: TEST_WEBHOOK_SECRET,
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
  return { app, authRepo };
}

describe("FinCore Phase 7: HMAC Webhooks, Duplicate Prevention, Sandbox & Notifications", () => {
  let app: ReturnType<typeof buildTestApp>["app"];
  let authRepo: InMemoryAuthRepository;

  beforeEach(() => {
    const setup = buildTestApp();
    app = setup.app;
    authRepo = setup.authRepo;
  });

  it("rejects tampered/expired webhook signatures, settles intent on valid webhook, prevents duplicates, and notifies merchant", async () => {
    const cust = await request(app).post("/api/v1/auth/register").send({
      email: "wh-cust@fincore.sim",
      password: "Password123!",
      fullName: "Webhook Customer",
    });
    const merch = await request(app).post("/api/v1/auth/register").send({
      email: "wh-merch@fincore.sim",
      password: "Password123!",
      fullName: "Webhook Merchant",
    });

    const custW = await request(app)
      .post("/api/v1/wallets")
      .set("Authorization", `Bearer ${cust.body.accessToken}`)
      .send({ currency: "USD" });
    const merchW = await request(app)
      .post("/api/v1/wallets")
      .set("Authorization", `Bearer ${merch.body.accessToken}`)
      .send({ currency: "USD" });

    await request(app)
      .post(`/api/v1/wallets/${custW.body.wallet.id}/deposit`)
      .set("Authorization", `Bearer ${cust.body.accessToken}`)
      .set("Idempotency-Key", "idem-wh-dep-1")
      .send({ amount: "200.00" });

    const pi = await request(app)
      .post("/api/v1/payment-intents")
      .set("Authorization", `Bearer ${merch.body.accessToken}`)
      .set("Idempotency-Key", "idem-wh-pi-1")
      .send({
        merchantWalletId: merchW.body.wallet.id,
        amount: "75.00",
        currency: "USD",
        captureMethod: "MANUAL",
      });
    const intentId = pi.body.paymentIntent.id as string;

    await request(app)
      .post(`/api/v1/payment-intents/${intentId}/authorize`)
      .set("Authorization", `Bearer ${cust.body.accessToken}`)
      .send({ customerWalletId: custW.body.wallet.id });

    const webhookPayload = {
      provider: "FINCORE_SIM_GATEWAY",
      externalEventId: "evt_settled_0001",
      eventType: "payment_intent.settled",
      paymentIntentId: intentId,
    };
    const raw = JSON.stringify(webhookPayload);

    // 1. Invalid signature -> 401
    const badSig = await request(app)
      .post("/api/v1/webhooks/ingest")
      .set("Content-Type", "application/json")
      .set("X-FinCore-Signature", "t=1700000000,v1=" + "a".repeat(64))
      .send(raw);
    expect(badSig.status).toBe(401);
    expect(badSig.body.error.code).toBe("INVALID_WEBHOOK_SIGNATURE");

    // 2. Valid HMAC signature -> 202 accepted + intent CAPTURED + notification sent
    const validSig = signWebhookPayload(raw, TEST_WEBHOOK_SECRET);
    const okRes = await request(app)
      .post("/api/v1/webhooks/ingest")
      .set("Content-Type", "application/json")
      .set("X-FinCore-Signature", validSig)
      .send(raw);
    expect(okRes.status).toBe(202);
    expect(okRes.body.status).toBe("accepted");

    const merchWalletAfter = await request(app)
      .get(`/api/v1/wallets/${merchW.body.wallet.id}`)
      .set("Authorization", `Bearer ${merch.body.accessToken}`);
    expect(merchWalletAfter.body.wallet.balance).toBe("75.0000");

    // 3. Duplicate webhook delivery -> 200 duplicate (idempotent, no extra notifications)
    const dupRes = await request(app)
      .post("/api/v1/webhooks/ingest")
      .set("Content-Type", "application/json")
      .set("X-FinCore-Signature", validSig)
      .send(raw);
    expect(dupRes.status).toBe(200);
    expect(dupRes.body.status).toBe("duplicate");

    const notifs = await request(app)
      .get("/api/v1/notifications")
      .set("Authorization", `Bearer ${merch.body.accessToken}`);
    expect(notifs.status).toBe(200);
    expect(notifs.body.data).toHaveLength(1);
    expect(notifs.body.data[0].isRead).toBe(false);

    // Mark notification read
    const readRes = await request(app)
      .patch(`/api/v1/notifications/${notifs.body.data[0].id}/read`)
      .set("Authorization", `Bearer ${merch.body.accessToken}`);
    expect(readRes.status).toBe(200);
    expect(readRes.body.notification.isRead).toBe(true);
  });

  it("enforces sandbox simulator RBAC and releases escrow on payment_intent.failed webhook", async () => {
    const cust = await request(app).post("/api/v1/auth/register").send({
      email: "fail-cust@fincore.sim",
      password: "Password123!",
      fullName: "Fail Customer",
    });
    const merch = await request(app).post("/api/v1/auth/register").send({
      email: "fail-merch@fincore.sim",
      password: "Password123!",
      fullName: "Fail Merchant",
    });

    const custW = await request(app)
      .post("/api/v1/wallets")
      .set("Authorization", `Bearer ${cust.body.accessToken}`)
      .send({ currency: "USD" });
    const merchW = await request(app)
      .post("/api/v1/wallets")
      .set("Authorization", `Bearer ${merch.body.accessToken}`)
      .send({ currency: "USD" });

    await request(app)
      .post(`/api/v1/wallets/${custW.body.wallet.id}/deposit`)
      .set("Authorization", `Bearer ${cust.body.accessToken}`)
      .set("Idempotency-Key", "idem-fail-dep-1")
      .send({ amount: "100.00" });

    const pi = await request(app)
      .post("/api/v1/payment-intents")
      .set("Authorization", `Bearer ${merch.body.accessToken}`)
      .set("Idempotency-Key", "idem-fail-pi-1")
      .send({
        merchantWalletId: merchW.body.wallet.id,
        amount: "60.00",
        currency: "USD",
        captureMethod: "MANUAL",
      });
    await request(app)
      .post(`/api/v1/payment-intents/${pi.body.paymentIntent.id}/authorize`)
      .set("Authorization", `Bearer ${cust.body.accessToken}`)
      .send({ customerWalletId: custW.body.wallet.id });

    // Customer cannot invoke sandbox simulator
    const forbiddenSim = await request(app)
      .post("/api/v1/webhooks/sandbox/simulate")
      .set("Authorization", `Bearer ${cust.body.accessToken}`)
      .send({
        externalEventId: "evt_unauth_1",
        eventType: "payment_intent.failed",
        paymentIntentId: pi.body.paymentIntent.id,
      });
    expect(forbiddenSim.status).toBe(403);

    const finHash = await bcrypt.hash("FinancePass123!", 6);
    await authRepo.createUserWithProfile({
      email: "fin-sim@fincore.sim",
      passwordHash: finHash,
      role: "FINANCE_ADMIN",
      fullName: "Finance Sim",
      countryCode: "US",
    });
    const finLogin = await request(app).post("/api/v1/auth/login").send({
      email: "fin-sim@fincore.sim",
      password: "FinancePass123!",
    });

    const simRes = await request(app)
      .post("/api/v1/webhooks/sandbox/simulate")
      .set("Authorization", `Bearer ${finLogin.body.accessToken}`)
      .send({
        externalEventId: "evt_fail_0001",
        eventType: "payment_intent.failed",
        paymentIntentId: pi.body.paymentIntent.id,
      });
    expect(simRes.status).toBe(202);

    // Escrow released back to customer wallet (100.0000)
    const custWalletAfter = await request(app)
      .get(`/api/v1/wallets/${custW.body.wallet.id}`)
      .set("Authorization", `Bearer ${cust.body.accessToken}`);
    expect(custWalletAfter.body.wallet.balance).toBe("100.0000");
  });
});
