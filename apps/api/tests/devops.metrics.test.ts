import fs from "node:fs";
import path from "node:path";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { loadEnv } from "../src/config/env";
import { createLogger } from "../src/core/logger";
import { InMemoryAuthRepository } from "../src/modules/auth/in-memory-auth.repository";
import { InMemoryLedgerRepository } from "../src/modules/ledger/in-memory-ledger.repository";
import { InMemoryOperationsRepository } from "../src/modules/operations/in-memory-operations.repository";

const REPO_ROOT = path.resolve(__dirname, "../../..");

describe("FinCore Phase 9: Monitoring Metrics & DevOps Hardening", () => {
  it("exposes /api/v1/metrics and tracks request counts without leaking secrets", async () => {
    const env = loadEnv({
      ...process.env,
      NODE_ENV: "test",
      JWT_ACCESS_SECRET: "test_access_secret_at_least_32_characters_long",
      JWT_REFRESH_SECRET: "test_refresh_secret_at_least_32_characters_long",
    });
    const authRepo = new InMemoryAuthRepository();
    const app = createApp({
      env,
      logger: createLogger("silent"),
      authRepo,
      ledgerRepo: new InMemoryLedgerRepository(authRepo),
      opsRepo: new InMemoryOperationsRepository(),
      checkDatabaseReady: async () => true,
      checkRedisReady: async () => true,
    });

    await request(app).get("/api/v1/health");
    const metricsRes = await request(app).get("/api/v1/metrics");
    expect(metricsRes.status).toBe(200);
    expect(metricsRes.body.service).toBe("fincore-api");
    expect(metricsRes.body.totalRequests).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(metricsRes.body)).not.toContain("test_access_secret");
  });

  it("enforces non-root containers, healthchecks, CI/CD workflows, and recovery scripts", () => {
    for (const dockerfile of [
      "infra/docker/api.Dockerfile",
      "infra/docker/web.Dockerfile",
      "infra/docker/risk-ai.Dockerfile",
    ]) {
      const content = fs.readFileSync(path.join(REPO_ROOT, dockerfile), "utf8");
      expect(content).toContain("USER fincore");
      expect(content).toContain("HEALTHCHECK");
    }

    expect(fs.existsSync(path.join(REPO_ROOT, ".dockerignore"))).toBe(true);
    expect(fs.existsSync(path.join(REPO_ROOT, ".github/workflows/ci.yml"))).toBe(true);
    expect(fs.existsSync(path.join(REPO_ROOT, ".github/workflows/security.yml"))).toBe(true);
    expect(fs.existsSync(path.join(REPO_ROOT, "db/scripts/backup.sh"))).toBe(true);
    expect(fs.existsSync(path.join(REPO_ROOT, "db/scripts/restore.sh"))).toBe(true);
  });
});
