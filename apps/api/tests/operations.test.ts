import bcrypt from "bcryptjs";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { loadEnv } from "../src/config/env";
import { createLogger } from "../src/core/logger";
import { InMemoryAuthRepository } from "../src/modules/auth/in-memory-auth.repository";
import { InMemoryLedgerRepository } from "../src/modules/ledger/in-memory-ledger.repository";
import { InMemoryOperationsRepository } from "../src/modules/operations/in-memory-operations.repository";

function buildTestApp() {
  const env = loadEnv({
    ...process.env,
    NODE_ENV: "test",
    JWT_ACCESS_SECRET: "test_access_secret_at_least_32_characters_long",
    JWT_REFRESH_SECRET: "test_refresh_secret_at_least_32_characters_long",
  });
  const logger = createLogger("silent");
  const authRepo = new InMemoryAuthRepository();
  const ledgerRepo = new InMemoryLedgerRepository(authRepo);
  const opsRepo = new InMemoryOperationsRepository();
  const app = createApp({
    env,
    logger,
    authRepo,
    ledgerRepo,
    opsRepo,
    checkDatabaseReady: async () => true,
    checkRedisReady: async () => true,
  });
  return { app, authRepo };
}

describe("FinCore Phase 4: Transfers, Payment Intents, Refunds, Disputes, Reconciliation & Statements", () => {
  let app: ReturnType<typeof buildTestApp>["app"];
  let authRepo: InMemoryAuthRepository;

  beforeEach(() => {
    const setup = buildTestApp();
    app = setup.app;
    authRepo = setup.authRepo;
  });

  async function seedUserAndWallet(email: string, role: "CUSTOMER" | "OPERATIONS_ANALYST" | "SUPPORT_AGENT" = "CUSTOMER", deposit?: string) {
    const hash = await bcrypt.hash("Password123!", 6);
    const user = await authRepo.createUserWithProfile({
      email,
      passwordHash: hash,
      role,
      fullName: email.split("@")[0]!,
      countryCode: "US",
    });
    const login = await request(app).post("/api/v1/auth/login").send({ email, password: "Password123!" });
    const token = login.body.accessToken as string;
    const wRes = await request(app)
      .post("/api/v1/wallets")
      .set("Authorization", `Bearer ${token}`)
      .send({ currency: "USD" });
    const walletId = wRes.body.wallet.id as string;
    if (deposit) {
      await request(app)
        .post(`/api/v1/wallets/${walletId}/deposit`)
        .set("Authorization", `Bearer ${token}`)
        .set("Idempotency-Key", `seed-dep-${walletId}`)
        .send({ amount: deposit });
    }
    return { user, token, walletId };
  }

  it("executes atomic idempotent transfers and computes accurate financial statements", async () => {
    const alice = await seedUserAndWallet("alice-trf@fincore.sim", "CUSTOMER", "500.00");
    const bob = await seedUserAndWallet("bob-trf@fincore.sim", "CUSTOMER", "50.00");

    // Transfer 125.75 from Alice to Bob
    const trf1 = await request(app)
      .post("/api/v1/transfers")
      .set("Authorization", `Bearer ${alice.token}`)
      .set("Idempotency-Key", "idem-trf-0001")
      .send({
        senderWalletId: alice.walletId,
        receiverWalletId: bob.walletId,
        amount: "125.75",
        description: "Rent split",
      });
    expect(trf1.status).toBe(201);
    expect(trf1.body.transfer.status).toBe("COMPLETED");

    // Idempotent replay does not double-transfer
    const trfReplay = await request(app)
      .post("/api/v1/transfers")
      .set("Authorization", `Bearer ${alice.token}`)
      .set("Idempotency-Key", "idem-trf-0001")
      .send({
        senderWalletId: alice.walletId,
        receiverWalletId: bob.walletId,
        amount: "125.75",
        description: "Rent split",
      });
    expect(trfReplay.status).toBe(200);
    expect(trfReplay.body.replayed).toBe(true);

    // Bob cannot transfer from Alice's wallet
    const forbiddenTrf = await request(app)
      .post("/api/v1/transfers")
      .set("Authorization", `Bearer ${bob.token}`)
      .set("Idempotency-Key", "idem-trf-steal")
      .send({
        senderWalletId: alice.walletId,
        receiverWalletId: bob.walletId,
        amount: "10.00",
      });
    expect(forbiddenTrf.status).toBe(403);

    const aliceStmt = await request(app)
      .get(`/api/v1/statements/wallets/${alice.walletId}`)
      .set("Authorization", `Bearer ${alice.token}`);
    expect(aliceStmt.status).toBe(200);
    expect(aliceStmt.body.statement.totalCredits).toBe("500.0000");
    expect(aliceStmt.body.statement.totalDebits).toBe("125.7500");
    expect(aliceStmt.body.statement.closingBalance).toBe("374.2500");

    const bobWallet = await request(app)
      .get(`/api/v1/wallets/${bob.walletId}`)
      .set("Authorization", `Bearer ${bob.token}`);
    expect(bobWallet.body.wallet.balance).toBe("175.7500");
  });

  it("enforces payment intent escrow lifecycle, partial/full refunds, and cancellation release", async () => {
    const customer = await seedUserAndWallet("buyer@fincore.sim", "CUSTOMER", "300.00");
    const merchant = await seedUserAndWallet("merchant@fincore.sim", "CUSTOMER", "0.00");

    // 1. Create MANUAL payment intent for 100.00
    const piRes = await request(app)
      .post("/api/v1/payment-intents")
      .set("Authorization", `Bearer ${merchant.token}`)
      .set("Idempotency-Key", "idem-pi-0001")
      .send({
        merchantWalletId: merchant.walletId,
        amount: "100.00",
        currency: "USD",
        captureMethod: "MANUAL",
        description: "Hardware order",
      });
    expect(piRes.status).toBe(201);
    const intentId = piRes.body.paymentIntent.id as string;

    // 2. Authorize holds 100.00 in SYSTEM_ESCROW
    const authRes = await request(app)
      .post(`/api/v1/payment-intents/${intentId}/authorize`)
      .set("Authorization", `Bearer ${customer.token}`)
      .send({ customerWalletId: customer.walletId });
    expect(authRes.status).toBe(200);
    expect(authRes.body.paymentIntent.status).toBe("AUTHORIZED");

    const buyerMid = await request(app)
      .get(`/api/v1/wallets/${customer.walletId}`)
      .set("Authorization", `Bearer ${customer.token}`);
    expect(buyerMid.body.wallet.balance).toBe("200.0000");

    // 3. Capture settles 100.00 from SYSTEM_ESCROW to merchant
    const capRes = await request(app)
      .post(`/api/v1/payment-intents/${intentId}/capture`)
      .set("Authorization", `Bearer ${merchant.token}`);
    expect(capRes.status).toBe(200);
    expect(capRes.body.paymentIntent.status).toBe("CAPTURED");
    const capTxId = capRes.body.paymentIntent.ledgerTransactionId as string;

    // Duplicate capture rejected
    const dupCap = await request(app)
      .post(`/api/v1/payment-intents/${intentId}/capture`)
      .set("Authorization", `Bearer ${merchant.token}`);
    expect(dupCap.status).toBe(422);

    // 4. Partial refund 40.00 by merchant returns funds to customer wallet
    const rfd1 = await request(app)
      .post("/api/v1/refunds-reversals")
      .set("Authorization", `Bearer ${merchant.token}`)
      .send({
        kind: "REFUND",
        originalTransactionId: capTxId,
        amount: "40.00",
        reason: "Partial item return",
      });
    expect(rfd1.status).toBe(201);

    // Over-refund 70.00 rejected
    const overRfd = await request(app)
      .post("/api/v1/refunds-reversals")
      .set("Authorization", `Bearer ${merchant.token}`)
      .send({
        kind: "REFUND",
        originalTransactionId: capTxId,
        amount: "70.00",
        reason: "Too much",
      });
    expect(overRfd.status).toBe(422);
    expect(overRfd.body.error.code).toBe("REFUND_EXCEEDS_ORIGINAL");

    // Remaining 60.00 full refund succeeds and marks intent REFUNDED
    const rfd2 = await request(app)
      .post("/api/v1/refunds-reversals")
      .set("Authorization", `Bearer ${merchant.token}`)
      .send({
        kind: "REFUND",
        originalTransactionId: capTxId,
        amount: "60.00",
        reason: "Remainder returned",
      });
    expect(rfd2.status).toBe(201);

    const buyerFinal = await request(app)
      .get(`/api/v1/wallets/${customer.walletId}`)
      .set("Authorization", `Bearer ${customer.token}`);
    expect(buyerFinal.body.wallet.balance).toBe("300.0000");

    // 5. Create second MANUAL intent, authorize, then CANCEL -> releases escrow
    const pi2 = await request(app)
      .post("/api/v1/payment-intents")
      .set("Authorization", `Bearer ${merchant.token}`)
      .set("Idempotency-Key", "idem-pi-0002")
      .send({
        merchantWalletId: merchant.walletId,
        amount: "50.00",
        currency: "USD",
        captureMethod: "MANUAL",
      });
    await request(app)
      .post(`/api/v1/payment-intents/${pi2.body.paymentIntent.id}/authorize`)
      .set("Authorization", `Bearer ${customer.token}`)
      .send({ customerWalletId: customer.walletId });
    const cancelRes = await request(app)
      .post(`/api/v1/payment-intents/${pi2.body.paymentIntent.id}/cancel`)
      .set("Authorization", `Bearer ${customer.token}`);
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.paymentIntent.status).toBe("CANCELLED");

    const buyerAfterCancel = await request(app)
      .get(`/api/v1/wallets/${customer.walletId}`)
      .set("Authorization", `Bearer ${customer.token}`);
    expect(buyerAfterCancel.body.wallet.balance).toBe("300.0000");
  });

  it("supports dispute workflow, batch reconciliation mismatch detection, and balanced trial balance", async () => {
    const alice = await seedUserAndWallet("disp-alice@fincore.sim", "CUSTOMER", "400.00");
    const bob = await seedUserAndWallet("disp-bob@fincore.sim", "CUSTOMER", "10.00");
    const analyst = await seedUserAndWallet("ops-analyst@fincore.sim", "OPERATIONS_ANALYST");
    const support = await seedUserAndWallet("support@fincore.sim", "SUPPORT_AGENT");

    const trf = await request(app)
      .post("/api/v1/transfers")
      .set("Authorization", `Bearer ${alice.token}`)
      .set("Idempotency-Key", "idem-trf-dispute")
      .send({
        senderWalletId: alice.walletId,
        receiverWalletId: bob.walletId,
        amount: "75.00",
      });
    const txId = trf.body.transaction.id as string;
    const refCode = trf.body.transaction.referenceCode as string;

    // Customer opens dispute
    const openDisp = await request(app)
      .post("/api/v1/disputes")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({
        transactionId: txId,
        reasonCode: "UNAUTHORIZED_TX",
        evidence: { note: "Did not recognize device" },
      });
    expect(openDisp.status).toBe(201);
    expect(openDisp.body.dispute.status).toBe("OPEN");

    // Support Agent reviews & resolves
    const resolveDisp = await request(app)
      .patch(`/api/v1/disputes/${openDisp.body.dispute.id}`)
      .set("Authorization", `Bearer ${support.token}`)
      .send({ status: "RESOLVED_WON", resolutionNotes: "Confirmed valid customer auth" });
    expect(resolveDisp.status).toBe(200);
    expect(resolveDisp.body.dispute.status).toBe("RESOLVED_WON");

    // Operations Analyst executes reconciliation with 1 exact match, 1 mismatch, and 1 missing ledger
    const today = new Date().toISOString().slice(0, 10);
    const reconRes = await request(app)
      .post("/api/v1/reconciliation/runs")
      .set("Authorization", `Bearer ${analyst.token}`)
      .send({
        runDate: today,
        sourceName: "SYNTHETIC_PROCESSOR_EOD",
        externalRecords: [
          { externalReference: refCode, amount: "75.0000", currency: "USD" },
          { externalReference: "EXT-UNKNOWN-999", amount: "12.0000", currency: "USD" },
        ],
      });
    expect(reconRes.status).toBe(201);
    expect(reconRes.body.run.matchedCount).toBe(1);
    expect(reconRes.body.run.discrepancyCount).toBeGreaterThanOrEqual(1);

    const missingLedgerItem = reconRes.body.run.items.find(
      (i: { discrepancyType: string }) => i.discrepancyType === "MISSING_LEDGER"
    );
    expect(missingLedgerItem).toBeTruthy();

    const resolveItem = await request(app)
      .patch(`/api/v1/reconciliation/items/${missingLedgerItem.id}`)
      .set("Authorization", `Bearer ${analyst.token}`)
      .send({ status: "RESOLVED", notes: "Test processor artifact cleared" });
    expect(resolveItem.status).toBe(200);
    expect(resolveItem.body.item.status).toBe("RESOLVED");

    const trialRes = await request(app)
      .get("/api/v1/ledger/trial-balance")
      .set("Authorization", `Bearer ${analyst.token}`);
    expect(trialRes.status).toBe(200);
    expect(trialRes.body.allBalanced).toBe(true);
  });
});
