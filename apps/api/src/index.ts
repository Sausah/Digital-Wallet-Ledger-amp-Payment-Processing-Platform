import "dotenv/config";
import Redis from "ioredis";
import { createApp, createPgHealthCheck } from "./app";
import { loadEnv } from "./config/env";
import { PgDatabase } from "./core/db";
import { createLogger } from "./core/logger";
import { PgAuthRepository } from "./modules/auth/pg-auth.repository";
import { PgLedgerRepository } from "./modules/ledger/pg-ledger.repository";
import { PgOperationsRepository } from "./modules/operations/pg-operations.repository";

async function main() {
  const env = loadEnv();
  const logger = createLogger(env.LOG_LEVEL);
  const db = new PgDatabase(env.DATABASE_URL);
  const redis = new Redis(env.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });
  const authRepo = new PgAuthRepository(db);
  const ledgerRepo = new PgLedgerRepository(db);
  const opsRepo = new PgOperationsRepository(db);

  const app = createApp({
    env,
    logger,
    authRepo,
    ledgerRepo,
    opsRepo,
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
    logger.info({ port: env.API_PORT, version: env.API_VERSION }, "fincore_api_listening");
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "fincore_api_shutting_down");
    server.close(async () => {
      await Promise.allSettled([db.close(), redis.quit()]);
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
