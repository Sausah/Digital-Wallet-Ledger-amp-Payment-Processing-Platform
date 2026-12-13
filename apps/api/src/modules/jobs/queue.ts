import { Queue } from "bullmq";
import Redis from "ioredis";

export const WEBHOOK_QUEUE_NAME = "fincore-webhooks";
export const NOTIFICATION_QUEUE_NAME = "fincore-notifications";

export interface WebhookJobPayload {
  webhookEventId: string;
  correlationId: string;
}

export interface NotificationJobPayload {
  userId: string;
  channel: "IN_APP" | "EMAIL_SIM" | "WEBHOOK_SIM";
  title: string;
  body: string;
  category: string;
  metadata?: Record<string, unknown>;
}

export interface JobDispatcher {
  enqueueWebhookProcessing(payload: WebhookJobPayload): Promise<void>;
  enqueueNotification(payload: NotificationJobPayload): Promise<void>;
  close(): Promise<void>;
}

export class BullMqJobDispatcher implements JobDispatcher {
  private readonly webhookQueue: Queue<WebhookJobPayload>;
  private readonly notificationQueue: Queue<NotificationJobPayload>;

  constructor(private readonly connection: Redis) {
    this.webhookQueue = new Queue<WebhookJobPayload>(WEBHOOK_QUEUE_NAME, {
      connection,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: "exponential", delay: 1000 },
        removeOnComplete: 100,
        removeOnFail: 200,
      },
    });
    this.notificationQueue = new Queue<NotificationJobPayload>(NOTIFICATION_QUEUE_NAME, {
      connection,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: "exponential", delay: 500 },
        removeOnComplete: 100,
      },
    });
  }

  async enqueueWebhookProcessing(payload: WebhookJobPayload): Promise<void> {
    await this.webhookQueue.add("process-webhook", payload, {
      jobId: payload.webhookEventId,
    });
  }

  async enqueueNotification(payload: NotificationJobPayload): Promise<void> {
    await this.notificationQueue.add("send-notification", payload);
  }

  async close(): Promise<void> {
    await Promise.allSettled([this.webhookQueue.close(), this.notificationQueue.close()]);
  }
}

export class InProcessJobDispatcher implements JobDispatcher {
  constructor(
    private readonly onWebhook: (payload: WebhookJobPayload) => Promise<void>,
    private readonly onNotification: (payload: NotificationJobPayload) => Promise<void>
  ) {}

  async enqueueWebhookProcessing(payload: WebhookJobPayload): Promise<void> {
    await this.onWebhook(payload);
  }

  async enqueueNotification(payload: NotificationJobPayload): Promise<void> {
    await this.onNotification(payload);
  }

  async close(): Promise<void> {
    // No external connections to close
  }
}
