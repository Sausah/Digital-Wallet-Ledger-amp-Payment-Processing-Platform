import "dotenv/config";
import Redis from "ioredis";
import { createApp, createPgHealthCheck } from "./app";
import { loadEnv } from "./config/env";
import { PgDatabase } from "./core/db";
import { createLogger } from "./core/logger";
import { seedMemoryPreviewData } from "./dev-seed";
import { InMemoryAiRepository, PgAiRepository } from "./modules/ai/ai.repository";
import { HttpAiEngineClient } from "./modules/ai/ai.service";
import { InMemoryAuthRepository } from "./modules/auth/in-memory-auth.repository";
import { PgAuthRepository } from "./modules/auth/pg-auth.repository";
import { BullMqJobDispatcher } from "./modules/jobs/queue";
import { InMemoryLedgerRepository } from "./modules/ledger/in-memory-ledger.repository";
import { PgLedgerRepository } from "./modules/ledger/pg-ledger.repository";
import { InMemoryOperationsRepository } from "./modules/operations/in-memory-operations.repository";
import { PgOperationsRepository } from "./modules/operations/pg-operations.repository";
import { InMemoryRiskRepository, PgRiskRepository } from "./modules/risk/risk.repository";
import { HttpRiskEngineClient } from "./modules/risk/risk.service";
import {
  InMemoryNotificationsRepository,
  InMemoryWebhooksRepository,
  PgNotificationsRepository,
  PgWebhooksRepository,
} from "./modules/webhooks/webhooks-notifications.repository";

async function main() {
  const env = loadEnv();
  const logger = createLogger(env.LOG_LEVEL);
  const riskClient = new HttpRiskEngineClient(env.RISK_AI_SERVICE_URL, env.INTERNAL_SERVICE_TOKEN);
  const aiClient = new HttpAiEngineClient(env.RISK_AI_SERVICE_URL, env.INTERNAL_SERVICE_TOKEN);

  if (env.FINCORE_STORAGE_MODE === "memory") {
    const authRepo = new InMemoryAuthRepository();
    const ledgerRepo = new InMemoryLedgerRepository(authRepo);
    const opsRepo = new InMemoryOperationsRepository();
    const riskRepo = new InMemoryRiskRepository();
    const aiRepo = new InMemoryAiRepository();
    const webhooksRepo = new InMemoryWebhooksRepository();
    const notificationsRepo = new InMemoryNotificationsRepository();

    await seedMemoryPreviewData(authRepo, ledgerRepo, riskRepo);

    const app = createApp({
      env,
      logger,
      authRepo,
      ledgerRepo,
      opsRepo,
      riskRepo,
      riskClient,
      aiRepo,
      aiClient,
      webhooksRepo,
      notificationsRepo,
      checkDatabaseReady: async () => true,
      checkRedisReady: async () => true,
    });

    const server = app.listen(env.API_PORT, () => {
      logger.info(
        { port: env.API_PORT, version: env.API_VERSION, storageMode: "memory" },
        "fincore_api_listening"
      );
    });

    const shutdown = (signal: string) => {
      logger.info({ signal }, "fincore_api_shutting_down");
      server.close(() => process.exit(0));
    };
    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));
    return;
  }

  const db = new PgDatabase(env.DATABASE_URL);
  const redis = new Redis(env.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });
  const bullRedis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  const authRepo = new PgAuthRepository(db);
  const ledgerRepo = new PgLedgerRepository(db);
  const opsRepo = new PgOperationsRepository(db);
  const riskRepo = new PgRiskRepository(db);
  const aiRepo = new PgAiRepository(db);
  const webhooksRepo = new PgWebhooksRepository(db);
  const notificationsRepo = new PgNotificationsRepository(db);
  const jobDispatcher = new BullMqJobDispatcher(bullRedis);

  const app = createApp({
    env,
    logger,
    authRepo,
    ledgerRepo,
    opsRepo,
    riskRepo,
    riskClient,
    aiRepo,
    aiClient,
    webhooksRepo,
    notificationsRepo,
    jobDispatcher,
    checkDatabaseReady: createPgHealthCheck(db),
    checkRedisReady: async () => {
      try {
        if (redis.status === "wait") await redis.connect();
        const pong = await redis.ping();
        return pong === "PONG";
      } catch {
        return false;
      }
    },
  });

  const server = app.listen(env.API_PORT, () => {
    logger.info(
      { port: env.API_PORT, version: env.API_VERSION, storageMode: "postgres" },
      "fincore_api_listening"
    );
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "fincore_api_shutting_down");
    server.close(async () => {
      await Promise.allSettled([jobDispatcher.close(), db.close(), redis.quit(), bullRedis.quit()]);
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((err) => {
  console.error("Failed to start FinCore API:", err);
  process.exit(1);
});
