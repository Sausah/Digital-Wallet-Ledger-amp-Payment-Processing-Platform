import bcrypt from "bcryptjs";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { loadEnv } from "../src/config/env";
import { createLogger } from "../src/core/logger";
import { InMemoryAuthRepository } from "../src/modules/auth/in-memory-auth.repository";
import { InMemoryLedgerRepository } from "../src/modules/ledger/in-memory-ledger.repository";
import { InMemoryOperationsRepository } from "../src/modules/operations/in-memory-operations.repository";
import {
  formatMicrosToMoney,
  parseMoneyToMicros,
} from "../src/modules/ledger/money";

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
  return { app, authRepo, ledgerRepo };
}

describe("FinCore Phase 3: Money Precision, Wallets, Beneficiaries & Double-Entry Ledger", () => {
  let app: ReturnType<typeof buildTestApp>["app"];
  let authRepo: InMemoryAuthRepository;
  let ledgerRepo: InMemoryLedgerRepository;

  beforeEach(() => {
    const setup = buildTestApp();
    app = setup.app;
    authRepo = setup.authRepo;
    ledgerRepo = setup.ledgerRepo;
  });

  it("performs exact bigint decimal arithmetic without IEEE-754 float drift", () => {
    const sum = parseMoneyToMicros("0.1") + parseMoneyToMicros("0.2");
    expect(formatMicrosToMoney(sum)).toBe("0.3000");

    const large = parseMoneyToMicros("999999999999.9999") + parseMoneyToMicros("0.0001");
    expect(formatMicrosToMoney(large)).toBe("1000000000000.0000");

    expect(() => parseMoneyToMicros("10.12345")).toThrow();
    expect(() => parseMoneyToMicros("-5.00")).toThrow();
  });

  it("rejects unbalanced double-entry postings at the repository layer", async () => {
    const w1 = await ledgerRepo.createWallet({
      ownerUserId: null,
      accountNumber: "SYS-TEST-1",
      walletType: "SYSTEM_CLEARING",
      currency: "USD",
    });
    const w2 = await ledgerRepo.createWallet({
      ownerUserId: null,
      accountNumber: "SYS-TEST-2",
      walletType: "SYSTEM_RESERVE",
      currency: "USD",
    });

    await expect(
      ledgerRepo.postBalancedTransaction({
        referenceCode: "UNBAL-1",
        txType: "ADJUSTMENT",
        idempotencyKey: null,
        initiatedByUserId: "00000000-0000-4000-8000-000000000001",
        description: "Unbalanced attempt",
        postings: [
          { walletId: w1.id, entryType: "DEBIT", amount: "100.0000", currency: "USD" },
          { walletId: w2.id, entryType: "CREDIT", amount: "99.9999", currency: "USD" },
        ],
        correlationId: "corr-test",
        actorRole: "FINANCE_ADMIN",
      })
    ).rejects.toThrow(/Unbalanced postings/i);
  });

  it("handles wallet creation, deposits, withdrawals, idempotency replay, and conflict detection", async () => {
    const reg = await request(app).post("/api/v1/auth/register").send({
      email: "wallet-owner@fincore.sim",
      password: "Password123!",
      fullName: "Wallet Owner",
    });
    const token = reg.body.accessToken as string;

    const createRes = await request(app)
      .post("/api/v1/wallets")
      .set("Authorization", `Bearer ${token}`)
      .send({ currency: "USD" });
    expect(createRes.status).toBe(201);
    const walletId = createRes.body.wallet.id as string;
    expect(createRes.body.wallet.balance).toBe("0.0000");

    // Missing Idempotency-Key is rejected
    const missingKey = await request(app)
      .post(`/api/v1/wallets/${walletId}/deposit`)
      .set("Authorization", `Bearer ${token}`)
      .send({ amount: "100.00" });
    expect(missingKey.status).toBe(400);

    // Deposit 125.5000
    const dep1 = await request(app)
      .post(`/api/v1/wallets/${walletId}/deposit`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", "idem-dep-0001")
      .send({ amount: "125.50", description: "Initial synthetic funding" });
    expect(dep1.status).toBe(201);
    expect(dep1.body.wallet.balance).toBe("125.5000");
    expect(dep1.body.replayed).toBe(false);

    // Replay with identical Idempotency-Key and payload does NOT double-credit
    const depReplay = await request(app)
      .post(`/api/v1/wallets/${walletId}/deposit`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", "idem-dep-0001")
      .send({ amount: "125.50", description: "Initial synthetic funding" });
    expect(depReplay.status).toBe(200);
    expect(depReplay.body.replayed).toBe(true);
    expect(depReplay.body.wallet.balance).toBe("125.5000");

    // Same Idempotency-Key with DIFFERENT amount fails with 409 IDEMPOTENCY_CONFLICT
    const depConflict = await request(app)
      .post(`/api/v1/wallets/${walletId}/deposit`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", "idem-dep-0001")
      .send({ amount: "999.00", description: "Initial synthetic funding" });
    expect(depConflict.status).toBe(409);
    expect(depConflict.body.error.code).toBe("IDEMPOTENCY_CONFLICT");

    // Withdraw 25.2500 -> balance 100.2500
    const wdr1 = await request(app)
      .post(`/api/v1/wallets/${walletId}/withdraw`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", "idem-wdr-0001")
      .send({ amount: "25.25", description: "ATM simulation" });
    expect(wdr1.status).toBe(201);
    expect(wdr1.body.wallet.balance).toBe("100.2500");

    // Overdraft is rejected with 422 INSUFFICIENT_FUNDS
    const overdraft = await request(app)
      .post(`/api/v1/wallets/${walletId}/withdraw`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", "idem-wdr-0002")
      .send({ amount: "100.2501" });
    expect(overdraft.status).toBe(422);
    expect(overdraft.body.error.code).toBe("INSUFFICIENT_FUNDS");

    // Wallet entries reflect 2 postings (CREDIT 125.5000, DEBIT 25.2500)
    const entriesRes = await request(app)
      .get(`/api/v1/wallets/${walletId}/entries`)
      .set("Authorization", `Bearer ${token}`);
    expect(entriesRes.status).toBe(200);
    expect(entriesRes.body.data).toHaveLength(2);
  });

  it("enforces resource isolation, beneficiary currency validation, wallet freeze, and global trial balance", async () => {
    const aliceReg = await request(app).post("/api/v1/auth/register").send({
      email: "alice-w@fincore.sim",
      password: "Password123!",
      fullName: "Alice Wallet",
    });
    const bobReg = await request(app).post("/api/v1/auth/register").send({
      email: "bob-w@fincore.sim",
      password: "Password123!",
      fullName: "Bob Wallet",
    });

    const aliceWalletRes = await request(app)
      .post("/api/v1/wallets")
      .set("Authorization", `Bearer ${aliceReg.body.accessToken}`)
      .send({ currency: "USD" });
    const aliceWalletId = aliceWalletRes.body.wallet.id as string;

    // Bob cannot read or deposit into Alice's wallet
    const bobView = await request(app)
      .get(`/api/v1/wallets/${aliceWalletId}`)
      .set("Authorization", `Bearer ${bobReg.body.accessToken}`);
    expect(bobView.status).toBe(403);

    const bobDeposit = await request(app)
      .post(`/api/v1/wallets/${aliceWalletId}/deposit`)
      .set("Authorization", `Bearer ${bobReg.body.accessToken}`)
      .set("Idempotency-Key", "idem-bob-hack-1")
      .send({ amount: "50.00" });
    expect(bobDeposit.status).toBe(403);

    // Alice deposits 500 USD and creates an EUR beneficiary (currency mismatch on USD withdrawal)
    await request(app)
      .post(`/api/v1/wallets/${aliceWalletId}/deposit`)
      .set("Authorization", `Bearer ${aliceReg.body.accessToken}`)
      .set("Idempotency-Key", "idem-alice-dep-1")
      .send({ amount: "500.00" });

    const benEur = await request(app)
      .post("/api/v1/beneficiaries")
      .set("Authorization", `Bearer ${aliceReg.body.accessToken}`)
      .send({
        nickname: "Euro Bank",
        recipientName: "Alice EU",
        accountIdentifier: "DE89-SIM-0001",
        currency: "EUR",
      });
    expect(benEur.status).toBe(201);

    const mismatchWithdraw = await request(app)
      .post(`/api/v1/wallets/${aliceWalletId}/withdraw`)
      .set("Authorization", `Bearer ${aliceReg.body.accessToken}`)
      .set("Idempotency-Key", "idem-alice-wdr-mismatch")
      .send({ amount: "50.00", beneficiaryId: benEur.body.beneficiary.id });
    expect(mismatchWithdraw.status).toBe(422);
    expect(mismatchWithdraw.body.error.code).toBe("CURRENCY_MISMATCH");

    // Finance Admin freezes Alice's wallet and checks balanced trial balance
    const finHash = await bcrypt.hash("FinancePass123!", 6);
    await authRepo.createUserWithProfile({
      email: "finance@fincore.sim",
      passwordHash: finHash,
      role: "FINANCE_ADMIN",
      fullName: "Finance Admin",
      countryCode: "US",
    });
    const finLogin = await request(app).post("/api/v1/auth/login").send({
      email: "finance@fincore.sim",
      password: "FinancePass123!",
    });
    const finToken = finLogin.body.accessToken as string;

    const freezeRes = await request(app)
      .patch(`/api/v1/wallets/${aliceWalletId}/status`)
      .set("Authorization", `Bearer ${finToken}`)
      .send({ status: "FROZEN", reason: "Compliance review" });
    expect(freezeRes.status).toBe(200);
    expect(freezeRes.body.wallet.status).toBe("FROZEN");

    const frozenWithdraw = await request(app)
      .post(`/api/v1/wallets/${aliceWalletId}/withdraw`)
      .set("Authorization", `Bearer ${aliceReg.body.accessToken}`)
      .set("Idempotency-Key", "idem-alice-frozen-1")
      .send({ amount: "10.00" });
    expect(frozenWithdraw.status).toBe(422);
    expect(frozenWithdraw.body.error.code).toBe("WALLET_NOT_ACTIVE");

    const trialRes = await request(app)
      .get("/api/v1/ledger/trial-balance")
      .set("Authorization", `Bearer ${finToken}`);
    expect(trialRes.status).toBe(200);
    expect(trialRes.body.allBalanced).toBe(true);
    expect(trialRes.body.data[0].totalDebits).toBe("500.0000");
    expect(trialRes.body.data[0].totalCredits).toBe("500.0000");
  });
});
