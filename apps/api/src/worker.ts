import "dotenv/config";
import Redis from "ioredis";
import { loadEnv } from "./config/env";
import { PgDatabase } from "./core/db";
import { createLogger } from "./core/logger";

async function main() {
  const env = loadEnv();
  const logger = createLogger(env.LOG_LEVEL);
  const db = new PgDatabase(env.DATABASE_URL);
  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });

  logger.info("fincore_worker_initialized");

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "fincore_worker_shutting_down");
    await Promise.allSettled([db.close(), redis.quit()]);
    process.exit(0);
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((err) => {
  console.error("Failed to start FinCore worker:", err);
  process.exit(1);
});
