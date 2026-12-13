import crypto from "node:crypto";
import {
  AgentWorkflowDTO,
  AiConversationDTO,
  AiEvidenceRefDTO,
  AiMessageDTO,
} from "@fincore/shared-types";
import { DbProvider } from "../../core/db";
import { NotFoundError } from "../../core/errors";

export interface AiConversationRecord {
  id: string;
  userId: string;
  title: string;
  createdAt: Date;
  updatedAt: Date;
  messages?: AiMessageRecord[];
}

export interface AiMessageRecord {
  id: string;
  conversationId: string;
  role: "USER" | "ASSISTANT" | "SYSTEM" | "TOOL";
  content: string;
  evidenceRefs: AiEvidenceRefDTO[];
  modelProvider: string | null;
  modelName: string | null;
  tokenUsage: Record<string, number>;
  latencyMs: number | null;
  createdAt: Date;
}

export interface AgentWorkflowRecord {
  id: string;
  workflowType: string;
  initiatedByUserId: string;
  targetResourceType: string;
  targetResourceId: string | null;
  currentStep: string;
  status: string;
  stateJson: Record<string, unknown>;
  proposedAction: Record<string, unknown> | null;
  riskSummary: string | null;
  approvalDecision: "PENDING" | "APPROVED" | "REJECTED";
  reviewerUserId: string | null;
  decisionNotes: string | null;
  errorMessage: string | null;
  checkpointVersion: number;
  checkpoints: Array<{ checkpointVersion: number; stepName: string; createdAt: string }>;
  createdAt: Date;
  updatedAt: Date;
}

export interface AiRepository {
  createConversation(userId: string, title: string): Promise<AiConversationRecord>;
  findConversationById(id: string): Promise<AiConversationRecord | null>;
  listConversationsByUser(userId: string): Promise<AiConversationRecord[]>;
  insertMessage(input: {
    conversationId: string;
    role: "USER" | "ASSISTANT" | "SYSTEM" | "TOOL";
    content: string;
    evidenceRefs?: AiEvidenceRefDTO[];
    modelProvider?: string | null;
    modelName?: string | null;
    tokenUsage?: Record<string, number>;
    latencyMs?: number | null;
  }): Promise<AiMessageRecord>;
  findMessageById(messageId: string): Promise<AiMessageRecord | null>;
  upsertFeedback(input: {
    messageId: string;
    userId: string;
    rating: 1 | -1;
    comment?: string;
  }): Promise<void>;

  saveWorkflow(record: Omit<AgentWorkflowRecord, "createdAt" | "updatedAt">): Promise<AgentWorkflowRecord>;
  findWorkflowById(id: string): Promise<AgentWorkflowRecord | null>;
  listWorkflows(params: { initiatedByUserId?: string }): Promise<AgentWorkflowRecord[]>;
  updateWorkflow(
    id: string,
    patch: Partial<
      Pick<
        AgentWorkflowRecord,
        | "currentStep"
        | "status"
        | "stateJson"
        | "proposedAction"
        | "riskSummary"
        | "approvalDecision"
        | "reviewerUserId"
        | "decisionNotes"
        | "errorMessage"
        | "checkpointVersion"
        | "checkpoints"
      >
    >
  ): Promise<AgentWorkflowRecord>;
}

export function toAiMessageDTO(m: AiMessageRecord): AiMessageDTO {
  return {
    id: m.id,
    conversationId: m.conversationId,
    role: m.role,
    content: m.content,
    evidenceRefs: m.evidenceRefs,
    modelProvider: m.modelProvider,
    modelName: m.modelName,
    tokenUsage: m.tokenUsage,
    latencyMs: m.latencyMs,
    createdAt: m.createdAt.toISOString(),
  };
}

export function toAiConversationDTO(c: AiConversationRecord): AiConversationDTO {
  return {
    id: c.id,
    userId: c.userId,
    title: c.title,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    ...(c.messages ? { messages: c.messages.map(toAiMessageDTO) } : {}),
  };
}

export function toAgentWorkflowDTO(w: AgentWorkflowRecord): AgentWorkflowDTO {
  return {
    id: w.id,
    workflowType: w.workflowType,
    initiatedByUserId: w.initiatedByUserId,
    targetResourceType: w.targetResourceType,
    targetResourceId: w.targetResourceId,
    currentStep: w.currentStep,
    status: w.status,
    proposedAction: w.proposedAction,
    riskSummary: w.riskSummary,
    approvalDecision: w.approvalDecision,
    reviewerUserId: w.reviewerUserId,
    decisionNotes: w.decisionNotes,
    errorMessage: w.errorMessage,
    checkpointVersion: w.checkpointVersion,
    checkpoints: w.checkpoints,
    createdAt: w.createdAt.toISOString(),
    updatedAt: w.updatedAt.toISOString(),
  };
}

export class PgAiRepository implements AiRepository {
  constructor(private readonly db: DbProvider) {}

  async createConversation(userId: string, title: string): Promise<AiConversationRecord> {
    const res = await this.db.query<{
      id: string;
      user_id: string;
      title: string;
      created_at: Date;
      updated_at: Date;
    }>(
      `INSERT INTO ai_conversations (user_id, title) VALUES ($1, $2) RETURNING *`,
      [userId, title]
    );
    const r = res.rows[0]!;
    return {
      id: r.id,
      userId: r.user_id,
      title: r.title,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      messages: [],
    };
  }

  async findConversationById(id: string): Promise<AiConversationRecord | null> {
    const cRes = await this.db.query<{
      id: string;
      user_id: string;
      title: string;
      created_at: Date;
      updated_at: Date;
    }>(`SELECT * FROM ai_conversations WHERE id = $1`, [id]);
    const c = cRes.rows[0];
    if (!c) return null;

    const mRes = await this.db.query<{
      id: string;
      conversation_id: string;
      role: "USER" | "ASSISTANT" | "SYSTEM" | "TOOL";
      content: string;
      evidence_refs_json: AiEvidenceRefDTO[];
      model_provider: string | null;
      model_name: string | null;
      token_usage_json: Record<string, number>;
      latency_ms: number | null;
      created_at: Date;
    }>(`SELECT * FROM ai_messages WHERE conversation_id = $1 ORDER BY created_at ASC`, [id]);

    return {
      id: c.id,
      userId: c.user_id,
      title: c.title,
      createdAt: c.created_at,
      updatedAt: c.updated_at,
      messages: mRes.rows.map((m) => ({
        id: m.id,
        conversationId: m.conversation_id,
        role: m.role,
        content: m.content,
        evidenceRefs: m.evidence_refs_json ?? [],
        modelProvider: m.model_provider,
        modelName: m.model_name,
        tokenUsage: m.token_usage_json ?? {},
        latencyMs: m.latency_ms,
        createdAt: m.created_at,
      })),
    };
  }

  async listConversationsByUser(userId: string): Promise<AiConversationRecord[]> {
    const res = await this.db.query<{
      id: string;
      user_id: string;
      title: string;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT * FROM ai_conversations WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 50`,
      [userId]
    );
    return res.rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      title: r.title,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  async insertMessage(input: {
    conversationId: string;
    role: "USER" | "ASSISTANT" | "SYSTEM" | "TOOL";
    content: string;
    evidenceRefs?: AiEvidenceRefDTO[];
    modelProvider?: string | null;
    modelName?: string | null;
    tokenUsage?: Record<string, number>;
    latencyMs?: number | null;
  }): Promise<AiMessageRecord> {
    const res = await this.db.query<{
      id: string;
      conversation_id: string;
      role: "USER" | "ASSISTANT" | "SYSTEM" | "TOOL";
      content: string;
      evidence_refs_json: AiEvidenceRefDTO[];
      model_provider: string | null;
      model_name: string | null;
      token_usage_json: Record<string, number>;
      latency_ms: number | null;
      created_at: Date;
    }>(
      `INSERT INTO ai_messages (
         conversation_id, role, content, evidence_refs_json,
         model_provider, model_name, token_usage_json, latency_ms
       )
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7::jsonb, $8)
       RETURNING *`,
      [
        input.conversationId,
        input.role,
        input.content,
        JSON.stringify(input.evidenceRefs ?? []),
        input.modelProvider ?? null,
        input.modelName ?? null,
        JSON.stringify(input.tokenUsage ?? {}),
        input.latencyMs ?? null,
      ]
    );
    await this.db.query(`UPDATE ai_conversations SET updated_at = NOW() WHERE id = $1`, [
      input.conversationId,
    ]);
    const r = res.rows[0]!;
    return {
      id: r.id,
      conversationId: r.conversation_id,
      role: r.role,
      content: r.content,
      evidenceRefs: r.evidence_refs_json ?? [],
      modelProvider: r.model_provider,
      modelName: r.model_name,
      tokenUsage: r.token_usage_json ?? {},
      latencyMs: r.latency_ms,
      createdAt: r.created_at,
    };
  }

  async findMessageById(messageId: string): Promise<AiMessageRecord | null> {
    const res = await this.db.query<{
      id: string;
      conversation_id: string;
      role: "USER" | "ASSISTANT" | "SYSTEM" | "TOOL";
      content: string;
      evidence_refs_json: AiEvidenceRefDTO[];
      model_provider: string | null;
      model_name: string | null;
      token_usage_json: Record<string, number>;
      latency_ms: number | null;
      created_at: Date;
    }>(`SELECT * FROM ai_messages WHERE id = $1`, [messageId]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: r.id,
      conversationId: r.conversation_id,
      role: r.role,
      content: r.content,
      evidenceRefs: r.evidence_refs_json ?? [],
      modelProvider: r.model_provider,
      modelName: r.model_name,
      tokenUsage: r.token_usage_json ?? {},
      latencyMs: r.latency_ms,
      createdAt: r.created_at,
    };
  }

  async upsertFeedback(input: {
    messageId: string;
    userId: string;
    rating: 1 | -1;
    comment?: string;
  }): Promise<void> {
    await this.db.query(
      `INSERT INTO ai_feedback (message_id, user_id, rating, comment)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (message_id, user_id)
       DO UPDATE SET rating = EXCLUDED.rating, comment = EXCLUDED.comment`,
      [input.messageId, input.userId, input.rating, input.comment ?? null]
    );
  }

  async saveWorkflow(
    record: Omit<AgentWorkflowRecord, "createdAt" | "updatedAt">
  ): Promise<AgentWorkflowRecord> {
    return this.db.withTransaction(async (client) => {
      const wfRes = await client.query<{ created_at: Date; updated_at: Date }>(
        `INSERT INTO agent_workflows (
           id, workflow_type, initiated_by_user_id, target_resource_type,
           target_resource_id, current_step, status, state_json, checkpoint_version, error_message
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)
         RETURNING created_at, updated_at`,
        [
          record.id,
          record.workflowType,
          record.initiatedByUserId,
          record.targetResourceType,
          record.targetResourceId,
          record.currentStep,
          record.status,
          JSON.stringify({
            ...record.stateJson,
            proposedAction: record.proposedAction,
            riskSummary: record.riskSummary,
            checkpoints: record.checkpoints,
          }),
          record.checkpointVersion,
          record.errorMessage,
        ]
      );
      if (record.proposedAction) {
        await client.query(
          `INSERT INTO agent_approvals (
             workflow_id, proposed_action_json, risk_summary, requested_by_agent, decision
           )
           VALUES ($1, $2::jsonb, $3, 'FinCoreOpsAgent', $4)`,
          [
            record.id,
            JSON.stringify(record.proposedAction),
            record.riskSummary ?? "",
            record.approvalDecision,
          ]
        );
      }
      for (const cp of record.checkpoints) {
        await client.query(
          `INSERT INTO agent_checkpoints (workflow_id, checkpoint_version, step_name, state_snapshot_json)
           VALUES ($1, $2, $3, $4::jsonb)
           ON CONFLICT (workflow_id, checkpoint_version) DO NOTHING`,
          [record.id, cp.checkpointVersion, cp.stepName, JSON.stringify({ status: record.status })]
        );
      }
      return {
        ...record,
        createdAt: wfRes.rows[0]!.created_at,
        updatedAt: wfRes.rows[0]!.updated_at,
      };
    });
  }

  async findWorkflowById(id: string): Promise<AgentWorkflowRecord | null> {
    const res = await this.db.query<{
      id: string;
      workflow_type: string;
      initiated_by_user_id: string;
      target_resource_type: string;
      target_resource_id: string | null;
      current_step: string;
      status: string;
      state_json: Record<string, unknown>;
      checkpoint_version: number;
      error_message: string | null;
      created_at: Date;
      updated_at: Date;
    }>(`SELECT * FROM agent_workflows WHERE id = $1`, [id]);
    const w = res.rows[0];
    if (!w) return null;

    const appRes = await this.db.query<{
      decision: "PENDING" | "APPROVED" | "REJECTED";
      reviewer_user_id: string | null;
      decision_notes: string | null;
    }>(`SELECT decision, reviewer_user_id, decision_notes FROM agent_approvals WHERE workflow_id = $1 LIMIT 1`, [
      id,
    ]);
    const app = appRes.rows[0];

    return {
      id: w.id,
      workflowType: w.workflow_type,
      initiatedByUserId: w.initiated_by_user_id,
      targetResourceType: w.target_resource_type,
      targetResourceId: w.target_resource_id,
      currentStep: w.current_step,
      status: w.status,
      stateJson: w.state_json ?? {},
      proposedAction: (w.state_json?.proposedAction as Record<string, unknown>) ?? null,
      riskSummary: (w.state_json?.riskSummary as string) ?? null,
      approvalDecision: app?.decision ?? "PENDING",
      reviewerUserId: app?.reviewer_user_id ?? null,
      decisionNotes: app?.decision_notes ?? null,
      errorMessage: w.error_message,
      checkpointVersion: w.checkpoint_version,
      checkpoints:
        (w.state_json?.checkpoints as Array<{
          checkpointVersion: number;
          stepName: string;
          createdAt: string;
        }>) ?? [],
      createdAt: w.created_at,
      updatedAt: w.updated_at,
    };
  }

  async listWorkflows(params: { initiatedByUserId?: string }): Promise<AgentWorkflowRecord[]> {
    const cond = params.initiatedByUserId ? `WHERE initiated_by_user_id = $1` : "";
    const values = params.initiatedByUserId ? [params.initiatedByUserId] : [];
    const res = await this.db.query<{ id: string }>(
      `SELECT id FROM agent_workflows ${cond} ORDER BY created_at DESC LIMIT 50`,
      values
    );
    const items: AgentWorkflowRecord[] = [];
    for (const row of res.rows) {
      const full = await this.findWorkflowById(row.id);
      if (full) items.push(full);
    }
    return items;
  }

  async updateWorkflow(
    id: string,
    patch: Partial<
      Pick<
        AgentWorkflowRecord,
        | "currentStep"
        | "status"
        | "stateJson"
        | "proposedAction"
        | "riskSummary"
        | "approvalDecision"
        | "reviewerUserId"
        | "decisionNotes"
        | "errorMessage"
        | "checkpointVersion"
        | "checkpoints"
      >
    >
  ): Promise<AgentWorkflowRecord> {
    const existing = await this.findWorkflowById(id);
    if (!existing) throw new NotFoundError("AgentWorkflow");

    const mergedState = {
      ...existing.stateJson,
      ...(patch.stateJson ?? {}),
      proposedAction: patch.proposedAction ?? existing.proposedAction,
      riskSummary: patch.riskSummary ?? existing.riskSummary,
      checkpoints: patch.checkpoints ?? existing.checkpoints,
    };

    await this.db.query(
      `UPDATE agent_workflows
       SET current_step = COALESCE($2, current_step),
           status = COALESCE($3, status),
           state_json = $4::jsonb,
           error_message = $5,
           checkpoint_version = COALESCE($6, checkpoint_version),
           updated_at = NOW()
       WHERE id = $1`,
      [
        id,
        patch.currentStep ?? null,
        patch.status ?? null,
        JSON.stringify(mergedState),
        patch.errorMessage !== undefined ? patch.errorMessage : existing.errorMessage,
        patch.checkpointVersion ?? null,
      ]
    );

    if (patch.approvalDecision) {
      await this.db.query(
        `UPDATE agent_approvals
         SET decision = $2,
             reviewer_user_id = COALESCE($3, reviewer_user_id),
             decision_notes = COALESCE($4, decision_notes),
             decided_at = NOW()
         WHERE workflow_id = $1`,
        [id, patch.approvalDecision, patch.reviewerUserId ?? null, patch.decisionNotes ?? null]
      );
    }

    return (await this.findWorkflowById(id))!;
  }
}

export class InMemoryAiRepository implements AiRepository {
  private readonly conversations = new Map<string, AiConversationRecord>();
  private readonly messages = new Map<string, AiMessageRecord>();
  private readonly feedback = new Map<string, { rating: 1 | -1; comment?: string }>();
  private readonly workflows = new Map<string, AgentWorkflowRecord>();

  async createConversation(userId: string, title: string): Promise<AiConversationRecord> {
    const now = new Date();
    const record: AiConversationRecord = {
      id: crypto.randomUUID(),
      userId,
      title,
      createdAt: now,
      updatedAt: now,
      messages: [],
    };
    this.conversations.set(record.id, structuredClone(record));
    return structuredClone(record);
  }

  async findConversationById(id: string): Promise<AiConversationRecord | null> {
    const c = this.conversations.get(id);
    if (!c) return null;
    const msgs = Array.from(this.messages.values())
      .filter((m) => m.conversationId === id)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    return { ...structuredClone(c), messages: structuredClone(msgs) };
  }

  async listConversationsByUser(userId: string): Promise<AiConversationRecord[]> {
    return Array.from(this.conversations.values())
      .filter((c) => c.userId === userId)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
      .map((c) => structuredClone(c));
  }

  async insertMessage(input: {
    conversationId: string;
    role: "USER" | "ASSISTANT" | "SYSTEM" | "TOOL";
    content: string;
    evidenceRefs?: AiEvidenceRefDTO[];
    modelProvider?: string | null;
    modelName?: string | null;
    tokenUsage?: Record<string, number>;
    latencyMs?: number | null;
  }): Promise<AiMessageRecord> {
    const conv = this.conversations.get(input.conversationId);
    if (!conv) throw new NotFoundError("Conversation");
    const now = new Date();
    conv.updatedAt = now;
    const msg: AiMessageRecord = {
      id: crypto.randomUUID(),
      conversationId: input.conversationId,
      role: input.role,
      content: input.content,
      evidenceRefs: input.evidenceRefs ?? [],
      modelProvider: input.modelProvider ?? null,
      modelName: input.modelName ?? null,
      tokenUsage: input.tokenUsage ?? {},
      latencyMs: input.latencyMs ?? null,
      createdAt: now,
    };
    this.messages.set(msg.id, structuredClone(msg));
    return structuredClone(msg);
  }

  async findMessageById(messageId: string): Promise<AiMessageRecord | null> {
    const m = this.messages.get(messageId);
    return m ? structuredClone(m) : null;
  }

  async upsertFeedback(input: {
    messageId: string;
    userId: string;
    rating: 1 | -1;
    comment?: string;
  }): Promise<void> {
    this.feedback.set(`${input.messageId}:${input.userId}`, {
      rating: input.rating,
      comment: input.comment,
    });
  }

  async saveWorkflow(
    record: Omit<AgentWorkflowRecord, "createdAt" | "updatedAt">
  ): Promise<AgentWorkflowRecord> {
    const now = new Date();
    const full: AgentWorkflowRecord = {
      ...structuredClone(record),
      createdAt: now,
      updatedAt: now,
    };
    this.workflows.set(full.id, structuredClone(full));
    return structuredClone(full);
  }

  async findWorkflowById(id: string): Promise<AgentWorkflowRecord | null> {
    const w = this.workflows.get(id);
    return w ? structuredClone(w) : null;
  }

  async listWorkflows(params: { initiatedByUserId?: string }): Promise<AgentWorkflowRecord[]> {
    let items = Array.from(this.workflows.values());
    if (params.initiatedByUserId) {
      items = items.filter((w) => w.initiatedByUserId === params.initiatedByUserId);
    }
    items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return items.map((w) => structuredClone(w));
  }

  async updateWorkflow(
    id: string,
    patch: Partial<
      Pick<
        AgentWorkflowRecord,
        | "currentStep"
        | "status"
        | "stateJson"
        | "proposedAction"
        | "riskSummary"
        | "approvalDecision"
        | "reviewerUserId"
        | "decisionNotes"
        | "errorMessage"
        | "checkpointVersion"
        | "checkpoints"
      >
    >
  ): Promise<AgentWorkflowRecord> {
    const w = this.workflows.get(id);
    if (!w) throw new NotFoundError("AgentWorkflow");
    Object.assign(w, structuredClone(patch));
    w.updatedAt = new Date();
    return structuredClone(w);
  }
}
