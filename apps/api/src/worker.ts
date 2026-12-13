import "dotenv/config";
import { Worker } from "bullmq";
import Redis from "ioredis";
import { loadEnv } from "./config/env";
import { PgDatabase } from "./core/db";
import { createLogger } from "./core/logger";
import { PgAuthRepository } from "./modules/auth/pg-auth.repository";
import {
  BullMqJobDispatcher,
  NOTIFICATION_QUEUE_NAME,
  NotificationJobPayload,
  WEBHOOK_QUEUE_NAME,
  WebhookJobPayload,
} from "./modules/jobs/queue";
import { PgLedgerRepository } from "./modules/ledger/pg-ledger.repository";
import { PgOperationsRepository } from "./modules/operations/pg-operations.repository";
import { TransfersAndPaymentsService } from "./modules/operations/transfers-payments.service";
import {
  PgNotificationsRepository,
  PgWebhooksRepository,
} from "./modules/webhooks/webhooks-notifications.repository";
import { WebhooksAndSandboxService } from "./modules/webhooks/webhooks.service";

async function main() {
  const env = loadEnv();
  const logger = createLogger(env.LOG_LEVEL);
  const db = new PgDatabase(env.DATABASE_URL);
  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });

  const authRepo = new PgAuthRepository(db);
  const ledgerRepo = new PgLedgerRepository(db);
  const opsRepo = new PgOperationsRepository(db);
  const webhooksRepo = new PgWebhooksRepository(db);
  const notificationsRepo = new PgNotificationsRepository(db);
  const transfersPaymentsService = new TransfersAndPaymentsService(ledgerRepo, opsRepo, authRepo);
  const dispatcher = new BullMqJobDispatcher(redis);

  const webhooksService = new WebhooksAndSandboxService(
    env,
    webhooksRepo,
    notificationsRepo,
    opsRepo,
    ledgerRepo,
    transfersPaymentsService,
    authRepo,
    dispatcher
  );

  const webhookWorker = new Worker<WebhookJobPayload>(
    WEBHOOK_QUEUE_NAME,
    async (job) => {
      logger.info({ jobId: job.id, webhookEventId: job.data.webhookEventId }, "processing_webhook_job");
      await webhooksService.processQueuedWebhook(job.data.webhookEventId, job.data.correlationId);
    },
    { connection: redis, concurrency: 5 }
  );

  const notificationWorker = new Worker<NotificationJobPayload>(
    NOTIFICATION_QUEUE_NAME,
    async (job) => {
      await notificationsRepo.createNotification(job.data);
    },
    { connection: redis, concurrency: 10 }
  );

  webhookWorker.on("failed", (job, err) => {
    logger.error({ jobId: job?.id, err }, "webhook_job_failed");
  });
  notificationWorker.on("failed", (job, err) => {
    logger.error({ jobId: job?.id, err }, "notification_job_failed");
  });

  logger.info("fincore_bullmq_workers_listening");

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "fincore_worker_shutting_down");
    await Promise.allSettled([
      webhookWorker.close(),
      notificationWorker.close(),
      dispatcher.close(),
      db.close(),
      redis.quit(),
    ]);
    process.exit(0);
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((err) => {
  console.error("Failed to start FinCore worker:", err);
  process.exit(1);
});
