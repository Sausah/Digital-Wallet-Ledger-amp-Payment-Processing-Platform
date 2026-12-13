import bcrypt from "bcryptjs";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { loadEnv } from "../src/config/env";
import { createLogger } from "../src/core/logger";
import { InMemoryAuthRepository } from "../src/modules/auth/in-memory-auth.repository";
import { InMemoryLedgerRepository } from "../src/modules/ledger/in-memory-ledger.repository";
import { InMemoryOperationsRepository } from "../src/modules/operations/in-memory-operations.repository";
import { InMemoryRiskRepository } from "../src/modules/risk/risk.repository";
import { RiskEngineClient } from "../src/modules/risk/risk.service";

function createTestRiskClient(): RiskEngineClient {
  return {
    async evaluateRisk(input) {
      const high = Number(input.amount) >= 10000;
      return {
        riskScore: high ? "80.00" : "10.00",
        severity: high ? "CRITICAL" : "LOW",
        recommendedAction: high ? "BLOCK_AND_ESCALATE" : "ALLOW",
        shouldCreateAlert: high,
        alertType: high ? "HIGH_AMOUNT_THRESHOLD" : "BASELINE_CHECK",
        triggers: high
          ? [
              {
                ruleCode: "HIGH_AMOUNT_THRESHOLD",
                weight: "35.00",
                detail: `Amount ${input.amount} exceeds threshold`,
              },
            ]
          : [],
      };
    },
    async previewFees(input) {
      return {
        grossAmount: input.grossAmount,
        feeAmount: "15.3000",
        netAmount: "984.7000",
      };
    },
  };
}

describe("FinCore Phase 5: Express Risk Alerts & Fee Preview Integration", () => {
  let app: ReturnType<typeof createApp>;
  let authRepo: InMemoryAuthRepository;

  beforeEach(() => {
    const env = loadEnv({
      ...process.env,
      NODE_ENV: "test",
      JWT_ACCESS_SECRET: "test_access_secret_at_least_32_characters_long",
      JWT_REFRESH_SECRET: "test_refresh_secret_at_least_32_characters_long",
    });
    authRepo = new InMemoryAuthRepository();
    const ledgerRepo = new InMemoryLedgerRepository(authRepo);
    const opsRepo = new InMemoryOperationsRepository();
    const riskRepo = new InMemoryRiskRepository();
    app = createApp({
      env,
      logger: createLogger("silent"),
      authRepo,
      ledgerRepo,
      opsRepo,
      riskRepo,
      riskClient: createTestRiskClient(),
      checkDatabaseReady: async () => true,
      checkRedisReady: async () => true,
    });
  });

  it("evaluates risk, persists alerts for analysts, enforces RBAC, and triages alerts", async () => {
    const custReg = await request(app).post("/api/v1/auth/register").send({
      email: "cust-risk@fincore.sim",
      password: "Password123!",
      fullName: "Customer Risk",
    });
    const custToken = custReg.body.accessToken as string;

    // Customer can preview fees
    const feeRes = await request(app)
      .post("/api/v1/risk/fees/preview")
      .set("Authorization", `Bearer ${custToken}`)
      .send({ grossAmount: "1000.00", feeBps: 150, fixedFee: "0.30" });
    expect(feeRes.status).toBe(200);
    expect(feeRes.body.netAmount).toBe("984.7000");

    // Customer CANNOT evaluate or list risk alerts
    const custEval = await request(app)
      .post("/api/v1/risk/evaluate")
      .set("Authorization", `Bearer ${custToken}`)
      .send({
        userId: custReg.body.user.id,
        walletId: custReg.body.user.id,
        amount: "15000.00",
        currency: "USD",
      });
    expect(custEval.status).toBe(403);

    const analystHash = await bcrypt.hash("Password123!", 6);
    await authRepo.createUserWithProfile({
      email: "analyst-risk@fincore.sim",
      passwordHash: analystHash,
      role: "OPERATIONS_ANALYST",
      fullName: "Risk Analyst",
      countryCode: "US",
    });
    const analystLogin = await request(app).post("/api/v1/auth/login").send({
      email: "analyst-risk@fincore.sim",
      password: "Password123!",
    });
    const analystToken = analystLogin.body.accessToken as string;

    const evalRes = await request(app)
      .post("/api/v1/risk/evaluate")
      .set("Authorization", `Bearer ${analystToken}`)
      .send({
        userId: custReg.body.user.id,
        walletId: custReg.body.user.id,
        amount: "15000.00",
        currency: "USD",
        txCountLastHour: 18,
        isNewCounterparty: true,
      });
    expect(evalRes.status).toBe(201);
    expect(evalRes.body.severity).toBe("CRITICAL");
    expect(evalRes.body.alert.status).toBe("OPEN");

    const listAlerts = await request(app)
      .get("/api/v1/risk/alerts")
      .set("Authorization", `Bearer ${analystToken}`);
    expect(listAlerts.status).toBe(200);
    expect(listAlerts.body.data).toHaveLength(1);

    const triage = await request(app)
      .patch(`/api/v1/risk/alerts/${evalRes.body.alert.id}`)
      .set("Authorization", `Bearer ${analystToken}`)
      .send({ status: "ESCALATED" });
    expect(triage.status).toBe(200);
    expect(triage.body.alert.status).toBe("ESCALATED");
  });
});
