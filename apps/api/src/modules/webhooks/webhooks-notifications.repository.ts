import crypto from "node:crypto";
import {
  NotificationChannel,
  NotificationDTO,
  WebhookEventDTO,
} from "@fincore/shared-types";
import { DbProvider } from "../../core/db";
import { NotFoundError } from "../../core/errors";

export interface NotificationRecord {
  id: string;
  userId: string;
  channel: NotificationChannel;
  title: string;
  body: string;
  category: string;
  isRead: boolean;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

export interface WebhookEventRecord {
  id: string;
  provider: string;
  externalEventId: string;
  eventType: string;
  signatureValid: boolean;
  payload: Record<string, unknown>;
  processingStatus: "RECEIVED" | "PROCESSING" | "PROCESSED" | "FAILED" | "DUPLICATE";
  errorMessage: string | null;
  receivedAt: Date;
  processedAt: Date | null;
}

export interface NotificationsRepository {
  createNotification(input: {
    userId: string;
    channel?: NotificationChannel;
    title: string;
    body: string;
    category: string;
    metadata?: Record<string, unknown>;
  }): Promise<NotificationRecord>;
  listByUser(params: {
    userId: string;
    unreadOnly?: boolean;
    page: number;
    limit: number;
  }): Promise<{ items: NotificationRecord[]; total: number }>;
  markRead(userId: string, notificationId: string): Promise<NotificationRecord>;
  markAllRead(userId: string): Promise<number>;
}

export interface WebhooksRepository {
  insertWebhookEventIfNew(input: {
    provider: string;
    externalEventId: string;
    eventType: string;
    signatureValid: boolean;
    payload: Record<string, unknown>;
  }): Promise<{ event: WebhookEventRecord; isDuplicate: boolean }>;
  updateWebhookStatus(
    id: string,
    status: "PROCESSING" | "PROCESSED" | "FAILED" | "DUPLICATE",
    errorMessage?: string | null
  ): Promise<WebhookEventRecord>;
  listWebhookEvents(params: {
    page: number;
    limit: number;
  }): Promise<{ items: WebhookEventRecord[]; total: number }>;
}

export function toNotificationDTO(n: NotificationRecord): NotificationDTO {
  return {
    id: n.id,
    userId: n.userId,
    channel: n.channel,
    title: n.title,
    body: n.body,
    category: n.category,
    isRead: n.isRead,
    metadata: n.metadata,
    createdAt: n.createdAt.toISOString(),
  };
}

export function toWebhookEventDTO(w: WebhookEventRecord): WebhookEventDTO {
  return {
    id: w.id,
    provider: w.provider,
    externalEventId: w.externalEventId,
    eventType: w.eventType,
    signatureValid: w.signatureValid,
    processingStatus: w.processingStatus,
    errorMessage: w.errorMessage,
    receivedAt: w.receivedAt.toISOString(),
    processedAt: w.processedAt ? w.processedAt.toISOString() : null,
  };
}

interface NotificationRow {
  id: string;
  user_id: string;
  channel: NotificationChannel;
  title: string;
  body: string;
  category: string;
  is_read: boolean;
  metadata_json: Record<string, unknown>;
  created_at: Date;
}

interface WebhookRow {
  id: string;
  provider: string;
  external_event_id: string;
  event_type: string;
  signature_valid: boolean;
  payload_json: Record<string, unknown>;
  processing_status: "RECEIVED" | "PROCESSING" | "PROCESSED" | "FAILED" | "DUPLICATE";
  error_message: string | null;
  received_at: Date;
  processed_at: Date | null;
}

const mapNotif = (r: NotificationRow): NotificationRecord => ({
  id: r.id,
  userId: r.user_id,
  channel: r.channel,
  title: r.title,
  body: r.body,
  category: r.category,
  isRead: r.is_read,
  metadata: r.metadata_json ?? {},
  createdAt: r.created_at,
});

const mapWebhook = (r: WebhookRow): WebhookEventRecord => ({
  id: r.id,
  provider: r.provider,
  externalEventId: r.external_event_id,
  eventType: r.event_type,
  signatureValid: r.signature_valid,
  payload: r.payload_json ?? {},
  processingStatus: r.processing_status,
  errorMessage: r.error_message,
  receivedAt: r.received_at,
  processedAt: r.processed_at,
});

export class PgNotificationsRepository implements NotificationsRepository {
  constructor(private readonly db: DbProvider) {}

  async createNotification(input: {
    userId: string;
    channel?: NotificationChannel;
    title: string;
    body: string;
    category: string;
    metadata?: Record<string, unknown>;
  }): Promise<NotificationRecord> {
    const res = await this.db.query<NotificationRow>(
      `INSERT INTO notifications (user_id, channel, title, body, category, metadata_json)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)
       RETURNING *`,
      [
        input.userId,
        input.channel ?? "IN_APP",
        input.title,
        input.body,
        input.category,
        JSON.stringify(input.metadata ?? {}),
      ]
    );
    return mapNotif(res.rows[0]!);
  }

  async listByUser(params: {
    userId: string;
    unreadOnly?: boolean;
    page: number;
    limit: number;
  }): Promise<{ items: NotificationRecord[]; total: number }> {
    const conds = [`user_id = $1`];
    const values: unknown[] = [params.userId];
    if (params.unreadOnly) conds.push(`is_read = FALSE`);
    const where = `WHERE ${conds.join(" AND ")}`;

    const countRes = await this.db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM notifications ${where}`,
      values
    );
    const offset = (params.page - 1) * params.limit;
    values.push(params.limit, offset);
    const rows = await this.db.query<NotificationRow>(
      `SELECT * FROM notifications ${where} ORDER BY created_at DESC LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );
    return {
      items: rows.rows.map(mapNotif),
      total: Number(countRes.rows[0]?.count ?? 0),
    };
  }

  async markRead(userId: string, notificationId: string): Promise<NotificationRecord> {
    const res = await this.db.query<NotificationRow>(
      `UPDATE notifications SET is_read = TRUE WHERE id = $1 AND user_id = $2 RETURNING *`,
      [notificationId, userId]
    );
    if (!res.rows[0]) throw new NotFoundError("Notification");
    return mapNotif(res.rows[0]);
  }

  async markAllRead(userId: string): Promise<number> {
    const res = await this.db.query(
      `UPDATE notifications SET is_read = TRUE WHERE user_id = $1 AND is_read = FALSE`,
      [userId]
    );
    return res.rowCount ?? 0;
  }
}

export class PgWebhooksRepository implements WebhooksRepository {
  constructor(private readonly db: DbProvider) {}

  async insertWebhookEventIfNew(input: {
    provider: string;
    externalEventId: string;
    eventType: string;
    signatureValid: boolean;
    payload: Record<string, unknown>;
  }): Promise<{ event: WebhookEventRecord; isDuplicate: boolean }> {
    const inserted = await this.db.query<WebhookRow>(
      `INSERT INTO webhook_events (
         provider, external_event_id, event_type, signature_valid, payload_json, processing_status
       )
       VALUES ($1, $2, $3, $4, $5::jsonb, 'RECEIVED')
       ON CONFLICT (provider, external_event_id) DO NOTHING
       RETURNING *`,
      [
        input.provider,
        input.externalEventId,
        input.eventType,
        input.signatureValid,
        JSON.stringify(input.payload),
      ]
    );

    if (inserted.rows[0]) {
      return { event: mapWebhook(inserted.rows[0]), isDuplicate: false };
    }

    const existing = await this.db.query<WebhookRow>(
      `SELECT * FROM webhook_events WHERE provider = $1 AND external_event_id = $2`,
      [input.provider, input.externalEventId]
    );
    return { event: mapWebhook(existing.rows[0]!), isDuplicate: true };
  }

  async updateWebhookStatus(
    id: string,
    status: "PROCESSING" | "PROCESSED" | "FAILED" | "DUPLICATE",
    errorMessage?: string | null
  ): Promise<WebhookEventRecord> {
    const res = await this.db.query<WebhookRow>(
      `UPDATE webhook_events
       SET processing_status = $2,
           error_message = $3,
           processed_at = CASE WHEN $2 IN ('PROCESSED', 'FAILED', 'DUPLICATE') THEN NOW() ELSE processed_at END
       WHERE id = $1
       RETURNING *`,
      [id, status, errorMessage ?? null]
    );
    if (!res.rows[0]) throw new NotFoundError("WebhookEvent");
    return mapWebhook(res.rows[0]);
  }

  async listWebhookEvents(params: {
    page: number;
    limit: number;
  }): Promise<{ items: WebhookEventRecord[]; total: number }> {
    const countRes = await this.db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM webhook_events`
    );
    const offset = (params.page - 1) * params.limit;
    const rows = await this.db.query<WebhookRow>(
      `SELECT * FROM webhook_events ORDER BY received_at DESC LIMIT $1 OFFSET $2`,
      [params.limit, offset]
    );
    return {
      items: rows.rows.map(mapWebhook),
      total: Number(countRes.rows[0]?.count ?? 0),
    };
  }
}

export class InMemoryNotificationsRepository implements NotificationsRepository {
  private readonly items = new Map<string, NotificationRecord>();

  async createNotification(input: {
    userId: string;
    channel?: NotificationChannel;
    title: string;
    body: string;
    category: string;
    metadata?: Record<string, unknown>;
  }): Promise<NotificationRecord> {
    const rec: NotificationRecord = {
      id: crypto.randomUUID(),
      userId: input.userId,
      channel: input.channel ?? "IN_APP",
      title: input.title,
      body: input.body,
      category: input.category,
      isRead: false,
      metadata: input.metadata ?? {},
      createdAt: new Date(),
    };
    this.items.set(rec.id, structuredClone(rec));
    return structuredClone(rec);
  }

  async listByUser(params: {
    userId: string;
    unreadOnly?: boolean;
    page: number;
    limit: number;
  }): Promise<{ items: NotificationRecord[]; total: number }> {
    let list = Array.from(this.items.values()).filter((n) => n.userId === params.userId);
    if (params.unreadOnly) list = list.filter((n) => !n.isRead);
    list.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const start = (params.page - 1) * params.limit;
    return {
      items: list.slice(start, start + params.limit).map((n) => structuredClone(n)),
      total: list.length,
    };
  }

  async markRead(userId: string, notificationId: string): Promise<NotificationRecord> {
    const n = this.items.get(notificationId);
    if (!n || n.userId !== userId) throw new NotFoundError("Notification");
    n.isRead = true;
    return structuredClone(n);
  }

  async markAllRead(userId: string): Promise<number> {
    let count = 0;
    for (const n of this.items.values()) {
      if (n.userId === userId && !n.isRead) {
        n.isRead = true;
        count += 1;
      }
    }
    return count;
  }
}

export class InMemoryWebhooksRepository implements WebhooksRepository {
  private readonly events = new Map<string, WebhookEventRecord>();
  private readonly dedupIndex = new Map<string, string>();

  async insertWebhookEventIfNew(input: {
    provider: string;
    externalEventId: string;
    eventType: string;
    signatureValid: boolean;
    payload: Record<string, unknown>;
  }): Promise<{ event: WebhookEventRecord; isDuplicate: boolean }> {
    const dedupKey = `${input.provider}::${input.externalEventId}`;
    const existingId = this.dedupIndex.get(dedupKey);
    if (existingId) {
      return { event: structuredClone(this.events.get(existingId)!), isDuplicate: true };
    }

    const rec: WebhookEventRecord = {
      id: crypto.randomUUID(),
      provider: input.provider,
      externalEventId: input.externalEventId,
      eventType: input.eventType,
      signatureValid: input.signatureValid,
      payload: input.payload,
      processingStatus: "RECEIVED",
      errorMessage: null,
      receivedAt: new Date(),
      processedAt: null,
    };
    this.events.set(rec.id, structuredClone(rec));
    this.dedupIndex.set(dedupKey, rec.id);
    return { event: structuredClone(rec), isDuplicate: false };
  }

  async updateWebhookStatus(
    id: string,
    status: "PROCESSING" | "PROCESSED" | "FAILED" | "DUPLICATE",
    errorMessage?: string | null
  ): Promise<WebhookEventRecord> {
    const ev = this.events.get(id);
    if (!ev) throw new NotFoundError("WebhookEvent");
    ev.processingStatus = status;
    ev.errorMessage = errorMessage ?? null;
    if (status === "PROCESSED" || status === "FAILED" || status === "DUPLICATE") {
      ev.processedAt = new Date();
    }
    return structuredClone(ev);
  }

  async listWebhookEvents(params: {
    page: number;
    limit: number;
  }): Promise<{ items: WebhookEventRecord[]; total: number }> {
    const list = Array.from(this.events.values()).sort(
      (a, b) => b.receivedAt.getTime() - a.receivedAt.getTime()
    );
    const start = (params.page - 1) * params.limit;
    return {
      items: list.slice(start, start + params.limit).map((e) => structuredClone(e)),
      total: list.length,
    };
  }
}
