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

describe("FinCore Phase 2 API: Auth, MFA, Token Rotation, RBAC & Profiles", () => {
  let app: ReturnType<typeof buildTestApp>["app"];
  let authRepo: InMemoryAuthRepository;

  beforeEach(() => {
    const setup = buildTestApp();
    app = setup.app;
    authRepo = setup.authRepo;
  });

  it("exposes health, readiness, and correlation IDs", async () => {
    const health = await request(app).get("/api/v1/health");
    expect(health.status).toBe(200);
    expect(health.body.status).toBe("ok");
    expect(health.headers["x-correlation-id"]).toBeTruthy();

    const ready = await request(app).get("/api/v1/ready");
    expect(ready.status).toBe(200);
    expect(ready.body.checks).toEqual({ postgres: "up", redis: "up" });
  });

  it("registers a customer, updates own profile, and enforces resource-level isolation", async () => {
    const regA = await request(app).post("/api/v1/auth/register").send({
      email: "alice@fincore.sim",
      password: "Password123!",
      fullName: "Alice Synthetic",
      countryCode: "US",
    });
    expect(regA.status).toBe(201);
    expect(regA.body.user.role).toBe("CUSTOMER");
    expect(regA.body.accessToken).toBeTruthy();
    expect(regA.body.refreshToken).toBeTruthy();

    const regB = await request(app).post("/api/v1/auth/register").send({
      email: "bob@fincore.sim",
      password: "Password123!",
      fullName: "Bob Synthetic",
      countryCode: "GB",
    });
    expect(regB.status).toBe(201);

    // Alice can update her own profile
    const patchMe = await request(app)
      .patch("/api/v1/users/me/profile")
      .set("Authorization", `Bearer ${regA.body.accessToken}`)
      .send({ fullName: "Alice Verified", address: { city: "Austin" } });
    expect(patchMe.status).toBe(200);
    expect(patchMe.body.user.profile.fullName).toBe("Alice Verified");
    expect(patchMe.body.user.profile.address.city).toBe("Austin");

    // Alice CANNOT view Bob's user record (resource-level authorization)
    const forbiddenOther = await request(app)
      .get(`/api/v1/users/${regB.body.user.id}`)
      .set("Authorization", `Bearer ${regA.body.accessToken}`);
    expect(forbiddenOther.status).toBe(403);
    expect(forbiddenOther.body.error.code).toBe("FORBIDDEN");

    // Alice CANNOT list all users (RBAC)
    const forbiddenList = await request(app)
      .get("/api/v1/users")
      .set("Authorization", `Bearer ${regA.body.accessToken}`);
    expect(forbiddenList.status).toBe(403);
  });

  it("rotates refresh tokens and revokes the entire session family on reuse", async () => {
    const reg = await request(app).post("/api/v1/auth/register").send({
      email: "rotator@fincore.sim",
      password: "Password123!",
      fullName: "Token Rotator",
    });
    const token1 = reg.body.refreshToken as string;

    // First rotation succeeds
    const refresh1 = await request(app)
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: token1 });
    expect(refresh1.status).toBe(200);
    const token2 = refresh1.body.refreshToken as string;
    expect(token2).not.toBe(token1);

    // Reusing old token1 triggers family revocation
    const reuseAttempt = await request(app)
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: token1 });
    expect(reuseAttempt.status).toBe(401);
    expect(reuseAttempt.body.error.code).toBe("TOKEN_REUSE_DETECTED");

    // Subsequent attempt with token2 in the compromised family also fails
    const compromisedToken2 = await request(app)
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: token2 });
    expect(compromisedToken2.status).toBe(401);
  });

  it("requires sensitive-action reauth to enable MFA and enforces MFA login challenge", async () => {
    const reg = await request(app).post("/api/v1/auth/register").send({
      email: "mfa@fincore.sim",
      password: "Password123!",
      fullName: "MFA User",
    });
    const accessToken = reg.body.accessToken as string;

    // Toggle MFA without reauth fails with REAUTH_REQUIRED
    const noReauth = await request(app)
      .post("/api/v1/auth/mfa/toggle")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ enabled: true });
    expect(noReauth.status).toBe(403);
    expect(noReauth.body.error.code).toBe("REAUTH_REQUIRED");

    // Reauthenticate for MFA_TOGGLE
    const reauth = await request(app)
      .post("/api/v1/auth/reauth")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ password: "Password123!", actionScope: "MFA_TOGGLE" });
    expect(reauth.status).toBe(200);

    const enableMfa = await request(app)
      .post("/api/v1/auth/mfa/toggle")
      .set("Authorization", `Bearer ${accessToken}`)
      .set("X-Reauth-Token", reauth.body.reauthToken)
      .send({ enabled: true });
    expect(enableMfa.status).toBe(200);
    expect(enableMfa.body.mfaEnabled).toBe(true);

    // Reauth token is single-use
    const replayReauth = await request(app)
      .post("/api/v1/auth/mfa/toggle")
      .set("Authorization", `Bearer ${accessToken}`)
      .set("X-Reauth-Token", reauth.body.reauthToken)
      .send({ enabled: false });
    expect(replayReauth.status).toBe(403);

    // Login now prompts for MFA challenge
    const login = await request(app).post("/api/v1/auth/login").send({
      email: "mfa@fincore.sim",
      password: "Password123!",
    });
    expect(login.status).toBe(200);
    expect(login.body.mfaRequired).toBe(true);
    expect(login.body.challengeToken).toBeTruthy();
    expect(login.body.simulatedMfaCodeHint).toMatch(/^\d{6}$/);

    // Verify MFA code completes session login
    const mfaVerify = await request(app).post("/api/v1/auth/mfa/verify").send({
      challengeToken: login.body.challengeToken,
      code: login.body.simulatedMfaCodeHint,
    });
    expect(mfaVerify.status).toBe(200);
    expect(mfaVerify.body.accessToken).toBeTruthy();
    expect(mfaVerify.body.user.email).toBe("mfa@fincore.sim");
  });

  it("enforces RBAC for Platform Admin role assignment and audit log access", async () => {
    const adminHash = await bcrypt.hash("AdminPass123!", 6);
    await authRepo.createUserWithProfile({
      email: "admin@fincore.sim",
      passwordHash: adminHash,
      role: "PLATFORM_ADMIN",
      fullName: "Platform Admin",
      countryCode: "US",
    });

    const customerReg = await request(app).post("/api/v1/auth/register").send({
      email: "analyst-candidate@fincore.sim",
      password: "Password123!",
      fullName: "Candidate User",
    });

    const adminLogin = await request(app).post("/api/v1/auth/login").send({
      email: "admin@fincore.sim",
      password: "AdminPass123!",
    });
    const adminToken = adminLogin.body.accessToken as string;

    const reauth = await request(app)
      .post("/api/v1/auth/reauth")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ password: "AdminPass123!", actionScope: "ROLE_ASSIGNMENT" });
    expect(reauth.status).toBe(200);

    const promote = await request(app)
      .patch(`/api/v1/users/${customerReg.body.user.id}/role`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("X-Reauth-Token", reauth.body.reauthToken)
      .send({ role: "OPERATIONS_ANALYST" });
    expect(promote.status).toBe(200);
    expect(promote.body.user.role).toBe("OPERATIONS_ANALYST");

    const auditRes = await request(app)
      .get("/api/v1/audit-logs")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.data.length).toBeGreaterThanOrEqual(2);
  });

  it("locks account after 5 consecutive failed logins", async () => {
    await request(app).post("/api/v1/auth/register").send({
      email: "lockme@fincore.sim",
      password: "Password123!",
      fullName: "Lock Target",
    });

    for (let i = 0; i < 4; i += 1) {
      const attempt = await request(app).post("/api/v1/auth/login").send({
        email: "lockme@fincore.sim",
        password: "WrongPassword1!",
      });
      expect(attempt.status).toBe(401);
    }

    const fifth = await request(app).post("/api/v1/auth/login").send({
      email: "lockme@fincore.sim",
      password: "WrongPassword1!",
    });
    expect(fifth.status).toBe(423);
    expect(fifth.body.error.code).toBe("ACCOUNT_LOCKED");
  });
});
