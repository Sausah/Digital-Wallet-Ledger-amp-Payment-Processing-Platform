import crypto from "node:crypto";
import {
  CurrencyCode,
  NotificationDTO,
  PaginationMeta,
  WebhookEventDTO,
} from "@fincore/shared-types";
import { ApiEnv } from "../../config/env";
import { UnauthorizedError, ValidationError } from "../../core/errors";
import { AuthRepository } from "../auth/auth.repository";
import { JobDispatcher } from "../jobs/queue";
import { LedgerRepository } from "../ledger/ledger.repository";
import { OperationsRepository } from "../operations/operations.repository";
import { TransfersAndPaymentsService } from "../operations/transfers-payments.service";
import {
  NotificationsRepository,
  toNotificationDTO,
  toWebhookEventDTO,
  WebhooksRepository,
} from "./webhooks-notifications.repository";

const SIGNATURE_TOLERANCE_SECONDS = 300;

export function signWebhookPayload(
  rawBody: string,
  secret: string,
  timestampSeconds = Math.floor(Date.now() / 1000)
): string {
  const hmac = crypto
    .createHmac("sha256", secret)
    .update(`${timestampSeconds}.${rawBody}`)
    .digest("hex");
  return `t=${timestampSeconds},v1=${hmac}`;
}

export function verifyWebhookSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): boolean {
  if (!signatureHeader) return false;
  const parts = Object.fromEntries(
    signatureHeader.split(",").map((kv) => {
      const [k, v] = kv.trim().split("=");
      return [k ?? "", v ?? ""];
    })
  );
  const ts = Number(parts.t);
  const sig = parts.v1;
  if (!Number.isFinite(ts) || !sig || !/^[a-f0-9]{64}$/i.test(sig)) {
    return false;
  }
  if (Math.abs(nowSeconds - ts) > SIGNATURE_TOLERANCE_SECONDS) {
    return false;
  }
  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${ts}.${rawBody}`)
    .digest("hex");
  return crypto.timingSafeEqual(
    Buffer.from(expected, "hex"),
    Buffer.from(sig, "hex")
  );
}

export interface IncomingWebhookPayload {
  provider: string;
  externalEventId: string;
  eventType: "payment_intent.settled" | "payment_intent.failed" | "payout.completed";
  paymentIntentId?: string;
  userId?: string;
  amount?: string;
  currency?: CurrencyCode;
}

export class WebhooksAndSandboxService {
  constructor(
    private readonly env: ApiEnv,
    private readonly webhooksRepo: WebhooksRepository,
    private readonly notificationsRepo: NotificationsRepository,
    private readonly opsRepo: OperationsRepository,
    private readonly ledgerRepo: LedgerRepository,
    private readonly transfersPaymentsService: TransfersAndPaymentsService,
    private readonly authRepo: AuthRepository,
    private readonly dispatcher: JobDispatcher
  ) {}

  async ingestSignedWebhook(
    rawBody: string,
    signatureHeader: string | undefined,
    payload: IncomingWebhookPayload,
    correlationId: string
  ): Promise<{ status: "accepted" | "duplicate"; event: WebhookEventDTO }> {
    const validSig = verifyWebhookSignature(
      rawBody,
      signatureHeader,
      this.env.WEBHOOK_SIGNING_SECRET
    );
    if (!validSig) {
      await this.authRepo.insertAuditLog({
        correlationId,
        actorUserId: null,
        actorRole: null,
        action: "WEBHOOK_SIGNATURE_INVALID",
        resourceType: "WEBHOOK_EVENT",
        resourceId: payload.externalEventId,
        afterState: { provider: payload.provider, eventType: payload.eventType },
      });
      throw new UnauthorizedError("Invalid or expired webhook signature", "INVALID_WEBHOOK_SIGNATURE");
    }

    const { event, isDuplicate } = await this.webhooksRepo.insertWebhookEventIfNew({
      provider: payload.provider,
      externalEventId: payload.externalEventId,
      eventType: payload.eventType,
      signatureValid: true,
      payload: payload as unknown as Record<string, unknown>,
    });

    if (isDuplicate) {
      return { status: "duplicate", event: toWebhookEventDTO(event) };
    }

    await this.dispatcher.enqueueWebhookProcessing({
      webhookEventId: event.id,
      correlationId,
    });

    return { status: "accepted", event: toWebhookEventDTO(event) };
  }

  /**
   * Executes a queued webhook event (called by BullMQ worker or InProcessJobDispatcher).
   */
  async processQueuedWebhook(webhookEventId: string, correlationId: string): Promise<void> {
    const list = await this.webhooksRepo.listWebhookEvents({ page: 1, limit: 200 });
    const ev = list.items.find((e) => e.id === webhookEventId);
    if (!ev || ev.processingStatus === "PROCESSED") return;

    await this.webhooksRepo.updateWebhookStatus(ev.id, "PROCESSING");

    try {
      const payload = ev.payload as unknown as IncomingWebhookPayload;
      if (payload.eventType === "payment_intent.settled" && payload.paymentIntentId) {
        const intent = await this.opsRepo.findPaymentIntentById(payload.paymentIntentId);
        if (intent && intent.status === "AUTHORIZED") {
          const merchantWallet = await this.ledgerRepo.findWalletById(intent.merchantWalletId);
          const actorId = merchantWallet?.ownerUserId ?? intent.customerWalletId ?? "system";
          await this.transfersPaymentsService.capturePaymentIntent(
            actorId,
            "FINANCE_ADMIN",
            intent.id,
            { correlationId, ipAddress: null, userAgent: "fincore-webhook-worker" }
          );
          if (merchantWallet?.ownerUserId) {
            await this.dispatcher.enqueueNotification({
              userId: merchantWallet.ownerUserId,
              channel: "IN_APP",
              title: "Payment Intent Settled",
              body: `Payment intent ${intent.id.slice(0, 8)} (${intent.amount} ${intent.currency}) captured via webhook.`,
              category: "PAYMENT",
              metadata: { paymentIntentId: intent.id },
            });
          }
        }
      } else if (payload.eventType === "payment_intent.failed" && payload.paymentIntentId) {
        const intent = await this.opsRepo.findPaymentIntentById(payload.paymentIntentId);
        if (intent && (intent.status === "CREATED" || intent.status === "AUTHORIZED")) {
          const customerWallet = intent.customerWalletId
            ? await this.ledgerRepo.findWalletById(intent.customerWalletId)
            : null;
          const actorId = customerWallet?.ownerUserId ?? "system";
          await this.transfersPaymentsService.cancelPaymentIntent(
            actorId,
            "FINANCE_ADMIN",
            intent.id,
            { correlationId, ipAddress: null, userAgent: "fincore-webhook-worker" }
          );
          if (customerWallet?.ownerUserId) {
            await this.dispatcher.enqueueNotification({
              userId: customerWallet.ownerUserId,
              channel: "IN_APP",
              title: "Payment Failed & Hold Released",
              body: `Payment intent ${intent.id.slice(0, 8)} failed; any escrow hold has been released.`,
              category: "PAYMENT",
              metadata: { paymentIntentId: intent.id },
            });
          }
        }
      } else if (payload.eventType === "payout.completed" && payload.userId) {
        await this.dispatcher.enqueueNotification({
          userId: payload.userId,
          channel: "IN_APP",
          title: "Simulated Payout Completed",
          body: `Synthetic payout ${payload.amount ?? ""} ${payload.currency ?? ""} settled (${payload.externalEventId}).`,
          category: "PAYOUT",
          metadata: { externalEventId: payload.externalEventId },
        });
      }

      await this.webhooksRepo.updateWebhookStatus(ev.id, "PROCESSED");
    } catch (err) {
      await this.webhooksRepo.updateWebhookStatus(
        ev.id,
        "FAILED",
        err instanceof Error ? err.message : "Webhook processing error"
      );
      throw err;
    }
  }

  /**
   * Simulates an external payment sandbox dispatching a signed webhook into FinCore.
   */
  async simulateSandboxWebhook(
    payload: IncomingWebhookPayload,
    correlationId: string
  ): Promise<{ status: "accepted" | "duplicate"; event: WebhookEventDTO }> {
    if (this.env.PAYMENT_SANDBOX_MODE !== "simulated" && this.env.PAYMENT_SANDBOX_MODE !== "sandbox") {
      throw new ValidationError("Payment sandbox mode is disabled");
    }
    const rawBody = JSON.stringify(payload);
    const sig = signWebhookPayload(rawBody, this.env.WEBHOOK_SIGNING_SECRET);
    return this.ingestSignedWebhook(rawBody, sig, payload, correlationId);
  }

  async listWebhookEvents(
    page: number,
    limit: number
  ): Promise<{ data: WebhookEventDTO[]; pagination: PaginationMeta }> {
    const { items, total } = await this.webhooksRepo.listWebhookEvents({ page, limit });
    return {
      data: items.map(toWebhookEventDTO),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async listNotifications(
    userId: string,
    unreadOnly: boolean,
    page: number,
    limit: number
  ): Promise<{ data: NotificationDTO[]; pagination: PaginationMeta }> {
    const { items, total } = await this.notificationsRepo.listByUser({
      userId,
      unreadOnly,
      page,
      limit,
    });
    return {
      data: items.map(toNotificationDTO),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async markNotificationRead(userId: string, notificationId: string): Promise<NotificationDTO> {
    const updated = await this.notificationsRepo.markRead(userId, notificationId);
    return toNotificationDTO(updated);
  }

  async markAllNotificationsRead(userId: string): Promise<{ markedCount: number }> {
    const markedCount = await this.notificationsRepo.markAllRead(userId);
    return { markedCount };
  }
}
