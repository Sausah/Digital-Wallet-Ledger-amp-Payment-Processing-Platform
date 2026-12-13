import {
  AgentWorkflowDTO,
  AiConversationDTO,
  AiEvidenceRefDTO,
  AiMessageDTO,
  UserRole,
} from "@fincore/shared-types";
import {
  AppError,
  BusinessRuleError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../core/errors";
import { AuthRepository } from "../auth/auth.repository";
import { RequestMeta } from "../auth/auth.service";
import { LedgerRepository } from "../ledger/ledger.repository";
import { OperationsRepository } from "../operations/operations.repository";
import { RiskRepository } from "../risk/risk.repository";
import {
  AiRepository,
  toAgentWorkflowDTO,
  toAiConversationDTO,
  toAiMessageDTO,
} from "./ai.repository";

export interface AiEngineClient {
  queryAssistant(
    input: {
      userId: string;
      role: UserRole;
      question: string;
      promptVersion?: string;
      inlineRecords: Array<{ id: string; type: string; title: string; snippet: string }>;
    },
    correlationId: string
  ): Promise<{
    answer: string;
    evidenceRefs: AiEvidenceRefDTO[];
    promptVersion: string;
    modelProvider: string;
    modelName: string;
    tokenUsage: Record<string, number>;
  }>;

  startWorkflow(
    input: {
      workflowType: string;
      initiatedByUserId: string;
      actorRole: UserRole;
      requestText: string;
      targetResourceId: string;
      parameters: Record<string, unknown>;
      authorizedContext: Array<Record<string, unknown>>;
      simulateTransientFailure?: boolean;
    },
    correlationId: string
  ): Promise<{
    workflowId: string;
    workflowType: string;
    targetResourceType: string;
    targetResourceId: string | null;
    currentStep: string;
    status: string;
    proposedAction: Record<string, unknown> | null;
    riskSummary: string;
    approvalDecision: "PENDING" | "APPROVED" | "REJECTED";
    errorMessage: string | null;
    checkpointVersion: number;
    checkpoints: Array<{ checkpointVersion: number; stepName: string; createdAt: string }>;
  }>;

  retryWorkflow(
    workflowId: string,
    correlationId: string
  ): Promise<{
    currentStep: string;
    status: string;
    proposedAction: Record<string, unknown> | null;
    riskSummary: string;
    errorMessage: string | null;
    checkpointVersion: number;
    checkpoints: Array<{ checkpointVersion: number; stepName: string; createdAt: string }>;
  }>;

  decideWorkflow(
    workflowId: string,
    input: { decision: "APPROVED" | "REJECTED"; reviewerUserId: string; decisionNotes?: string },
    correlationId: string
  ): Promise<{
    currentStep: string;
    status: string;
    approvalDecision: "PENDING" | "APPROVED" | "REJECTED";
    checkpointVersion: number;
    checkpoints: Array<{ checkpointVersion: number; stepName: string; createdAt: string }>;
  }>;
}

export class HttpAiEngineClient implements AiEngineClient {
  constructor(
    private readonly baseUrl: string,
    private readonly internalToken: string
  ) {}

  private headers(correlationId: string): Record<string, string> {
    return {
      "Content-Type": "application/json",
      Authorization: `Bearer ${this.internalToken}`,
      "X-Correlation-ID": correlationId,
    };
  }

  async queryAssistant(
    input: {
      userId: string;
      role: UserRole;
      question: string;
      promptVersion?: string;
      inlineRecords: Array<{ id: string; type: string; title: string; snippet: string }>;
    },
    correlationId: string
  ) {
    const res = await fetch(`${this.baseUrl}/api/v1/ai/assistant/query`, {
      method: "POST",
      headers: this.headers(correlationId),
      body: JSON.stringify({
        user_id: input.userId,
        role: input.role,
        question: input.question,
        prompt_version: input.promptVersion ?? null,
        inline_records: input.inlineRecords,
      }),
    });
    if (res.status === 400) {
      const err = (await res.json()) as { detail?: string };
      throw new ValidationError(err.detail ?? "Query rejected by AI safety policy");
    }
    if (!res.ok) {
      throw new AppError(502, "AI_SERVICE_UNAVAILABLE", "AI assistant service failed");
    }
    const body = (await res.json()) as {
      answer: string;
      evidence_refs: AiEvidenceRefDTO[];
      prompt_version: string;
      model_provider: string;
      model_name: string;
      token_usage: Record<string, number>;
    };
    return {
      answer: body.answer,
      evidenceRefs: body.evidence_refs,
      promptVersion: body.prompt_version,
      modelProvider: body.model_provider,
      modelName: body.model_name,
      tokenUsage: body.token_usage,
    };
  }

  async startWorkflow(
    input: {
      workflowType: string;
      initiatedByUserId: string;
      actorRole: UserRole;
      requestText: string;
      targetResourceId: string;
      parameters: Record<string, unknown>;
      authorizedContext: Array<Record<string, unknown>>;
      simulateTransientFailure?: boolean;
    },
    correlationId: string
  ) {
    const res = await fetch(`${this.baseUrl}/api/v1/agent/workflows`, {
      method: "POST",
      headers: this.headers(correlationId),
      body: JSON.stringify({
        workflow_type: input.workflowType,
        initiated_by_user_id: input.initiatedByUserId,
        actor_role: input.actorRole,
        request_text: input.requestText,
        target_resource_id: input.targetResourceId,
        parameters: input.parameters,
        authorized_context: input.authorizedContext,
        simulate_transient_failure: input.simulateTransientFailure ?? false,
      }),
    });
    if (!res.ok) {
      throw new AppError(502, "AI_SERVICE_UNAVAILABLE", "Agent workflow service failed");
    }
    const b = (await res.json()) as {
      workflow_id: string;
      workflow_type: string;
      target_resource_type: string;
      target_resource_id: string | null;
      current_step: string;
      status: string;
      proposed_action: Record<string, unknown> | null;
      risk_summary: string;
      approval_decision: "PENDING" | "APPROVED" | "REJECTED";
      error_message: string | null;
      checkpoint_version: number;
      checkpoints: Array<{ checkpoint_version: number; step_name: string; created_at: string }>;
    };
    return {
      workflowId: b.workflow_id,
      workflowType: b.workflow_type,
      targetResourceType: b.target_resource_type,
      targetResourceId: b.target_resource_id,
      currentStep: b.current_step,
      status: b.status,
      proposedAction: b.proposed_action,
      riskSummary: b.risk_summary,
      approvalDecision: b.approval_decision,
      errorMessage: b.error_message,
      checkpointVersion: b.checkpoint_version,
      checkpoints: b.checkpoints.map((cp) => ({
        checkpointVersion: cp.checkpoint_version,
        stepName: cp.step_name,
        createdAt: cp.created_at,
      })),
    };
  }

  async retryWorkflow(workflowId: string, correlationId: string) {
    const res = await fetch(`${this.baseUrl}/api/v1/agent/workflows/${workflowId}/retry`, {
      method: "POST",
      headers: this.headers(correlationId),
    });
    if (!res.ok) {
      throw new BusinessRuleError("WORKFLOW_RETRY_FAILED", "Workflow could not be retried");
    }
    const b = (await res.json()) as {
      current_step: string;
      status: string;
      proposed_action: Record<string, unknown> | null;
      risk_summary: string;
      error_message: string | null;
      checkpoint_version: number;
      checkpoints: Array<{ checkpoint_version: number; step_name: string; created_at: string }>;
    };
    return {
      currentStep: b.current_step,
      status: b.status,
      proposedAction: b.proposed_action,
      riskSummary: b.risk_summary,
      errorMessage: b.error_message,
      checkpointVersion: b.checkpoint_version,
      checkpoints: b.checkpoints.map((cp) => ({
        checkpointVersion: cp.checkpoint_version,
        stepName: cp.step_name,
        createdAt: cp.created_at,
      })),
    };
  }

  async decideWorkflow(
    workflowId: string,
    input: { decision: "APPROVED" | "REJECTED"; reviewerUserId: string; decisionNotes?: string },
    correlationId: string
  ) {
    const res = await fetch(`${this.baseUrl}/api/v1/agent/workflows/${workflowId}/decision`, {
      method: "POST",
      headers: this.headers(correlationId),
      body: JSON.stringify({
        decision: input.decision,
        reviewer_user_id: input.reviewerUserId,
        decision_notes: input.decisionNotes ?? null,
      }),
    });
    if (!res.ok) {
      throw new BusinessRuleError("WORKFLOW_DECISION_FAILED", "Workflow decision rejected");
    }
    const b = (await res.json()) as {
      current_step: string;
      status: string;
      approval_decision: "PENDING" | "APPROVED" | "REJECTED";
      checkpoint_version: number;
      checkpoints: Array<{ checkpoint_version: number; step_name: string; created_at: string }>;
    };
    return {
      currentStep: b.current_step,
      status: b.status,
      approvalDecision: b.approval_decision,
      checkpointVersion: b.checkpoint_version,
      checkpoints: b.checkpoints.map((cp) => ({
        checkpointVersion: cp.checkpoint_version,
        stepName: cp.step_name,
        createdAt: cp.created_at,
      })),
    };
  }
}

export class AiService {
  constructor(
    private readonly aiRepo: AiRepository,
    private readonly ledgerRepo: LedgerRepository,
    private readonly opsRepo: OperationsRepository,
    private readonly riskRepo: RiskRepository,
    private readonly authRepo: AuthRepository,
    private readonly aiClient: AiEngineClient
  ) {}

  private async gatherAuthorizedRecords(
    actorUserId: string,
    actorRole: UserRole
  ): Promise<Array<{ id: string; type: string; title: string; snippet: string }>> {
    const isStaff = actorRole !== "CUSTOMER";
    const records: Array<{ id: string; type: string; title: string; snippet: string }> = [];

    const wallets = await this.ledgerRepo.listWallets({
      ownerUserId: isStaff ? undefined : actorUserId,
      page: 1,
      limit: 5,
    });
    for (const w of wallets.items) {
      records.push({
        id: w.id,
        type: "WALLET",
        title: `Wallet ${w.accountNumber} (${w.currency})`,
        snippet: `Status=${w.status}, Balance=${w.cachedBalance} ${w.currency}`,
      });
    }

    const txs = await this.ledgerRepo.listLedgerTransactions({
      ownerUserId: isStaff ? undefined : actorUserId,
      page: 1,
      limit: 5,
    });
    for (const tx of txs.items) {
      records.push({
        id: tx.id,
        type: "LEDGER_TRANSACTION",
        title: `${tx.txType} ${tx.referenceCode}`,
        snippet: `Status=${tx.status}, Description=${tx.description}`,
      });
    }

    if (isStaff) {
      const alerts = await this.riskRepo.listAlerts({ page: 1, limit: 3 });
      for (const a of alerts.items) {
        records.push({
          id: a.id,
          type: "RISK_ALERT",
          title: `RiskAlert ${a.alertType} (${a.severity})`,
          snippet: `Score=${a.riskScore}, Status=${a.status}`,
        });
      }
    }

    return records;
  }

  async queryAssistant(
    actorUserId: string,
    actorRole: UserRole,
    input: { conversationId?: string; question: string; promptVersion?: string },
    meta: RequestMeta
  ): Promise<{ conversation: AiConversationDTO; userMessage: AiMessageDTO; assistantMessage: AiMessageDTO }> {
    let conv = input.conversationId
      ? await this.aiRepo.findConversationById(input.conversationId)
      : null;

    if (input.conversationId && !conv) {
      throw new NotFoundError("Conversation");
    }
    if (conv && conv.userId !== actorUserId) {
      throw new ForbiddenError("You are not authorized to access this conversation");
    }
    if (!conv) {
      conv = await this.aiRepo.createConversation(
        actorUserId,
        input.question.slice(0, 80)
      );
    }

    const inlineRecords = await this.gatherAuthorizedRecords(actorUserId, actorRole);
    const startMs = Date.now();
    const aiRes = await this.aiClient.queryAssistant(
      {
        userId: actorUserId,
        role: actorRole,
        question: input.question,
        promptVersion: input.promptVersion,
        inlineRecords,
      },
      meta.correlationId
    );
    const latencyMs = Date.now() - startMs;

    const userMsg = await this.aiRepo.insertMessage({
      conversationId: conv.id,
      role: "USER",
      content: input.question,
    });

    const assistantMsg = await this.aiRepo.insertMessage({
      conversationId: conv.id,
      role: "ASSISTANT",
      content: aiRes.answer,
      evidenceRefs: aiRes.evidenceRefs,
      modelProvider: aiRes.modelProvider,
      modelName: aiRes.modelName,
      tokenUsage: aiRes.tokenUsage,
      latencyMs,
    });

    await this.authRepo.insertAuditLog({
      correlationId: meta.correlationId,
      actorUserId,
      actorRole,
      action: "AI_ASSISTANT_QUERIED",
      resourceType: "AI_CONVERSATION",
      resourceId: conv.id,
      afterState: { promptVersion: aiRes.promptVersion, evidenceCount: aiRes.evidenceRefs.length },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    const refreshedConv = (await this.aiRepo.findConversationById(conv.id))!;
    return {
      conversation: toAiConversationDTO(refreshedConv),
      userMessage: toAiMessageDTO(userMsg),
      assistantMessage: toAiMessageDTO(assistantMsg),
    };
  }

  async listConversations(userId: string): Promise<AiConversationDTO[]> {
    const list = await this.aiRepo.listConversationsByUser(userId);
    return list.map(toAiConversationDTO);
  }

  async getConversation(userId: string, conversationId: string): Promise<AiConversationDTO> {
    const conv = await this.aiRepo.findConversationById(conversationId);
    if (!conv) throw new NotFoundError("Conversation");
    if (conv.userId !== userId) {
      throw new ForbiddenError("You are not authorized to access this conversation");
    }
    return toAiConversationDTO(conv);
  }

  async submitFeedback(
    userId: string,
    messageId: string,
    rating: 1 | -1,
    comment?: string
  ): Promise<void> {
    const msg = await this.aiRepo.findMessageById(messageId);
    if (!msg) throw new NotFoundError("Message");
    const conv = await this.aiRepo.findConversationById(msg.conversationId);
    if (!conv || conv.userId !== userId) {
      throw new ForbiddenError("You are not authorized to rate this message");
    }
    await this.aiRepo.upsertFeedback({ messageId, userId, rating, comment });
  }

  async startAgentWorkflow(
    actorUserId: string,
    actorRole: UserRole,
    input: {
      workflowType: string;
      requestText: string;
      targetResourceId: string;
      parameters: Record<string, unknown>;
      simulateTransientFailure?: boolean;
    },
    meta: RequestMeta
  ): Promise<AgentWorkflowDTO> {
    const authorizedContext = await this.gatherAuthorizedRecords(actorUserId, actorRole);
    const engineRes = await this.aiClient.startWorkflow(
      {
        workflowType: input.workflowType,
        initiatedByUserId: actorUserId,
        actorRole,
        requestText: input.requestText,
        targetResourceId: input.targetResourceId,
        parameters: input.parameters,
        authorizedContext,
        simulateTransientFailure: input.simulateTransientFailure,
      },
      meta.correlationId
    );

    const saved = await this.aiRepo.saveWorkflow({
      id: engineRes.workflowId,
      workflowType: engineRes.workflowType,
      initiatedByUserId: actorUserId,
      targetResourceType: engineRes.targetResourceType,
      targetResourceId: engineRes.targetResourceId,
      currentStep: engineRes.currentStep,
      status: engineRes.status,
      stateJson: {
        requestText: input.requestText,
        parameters: input.parameters,
      },
      proposedAction: engineRes.proposedAction,
      riskSummary: engineRes.riskSummary,
      approvalDecision: engineRes.approvalDecision,
      reviewerUserId: null,
      decisionNotes: null,
      errorMessage: engineRes.errorMessage,
      checkpointVersion: engineRes.checkpointVersion,
      checkpoints: engineRes.checkpoints,
    });

    await this.authRepo.insertAuditLog({
      correlationId: meta.correlationId,
      actorUserId,
      actorRole,
      action: "AGENT_WORKFLOW_STARTED",
      resourceType: "AGENT_WORKFLOW",
      resourceId: saved.id,
      afterState: { status: saved.status, workflowType: saved.workflowType },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return toAgentWorkflowDTO(saved);
  }

  async retryWorkflow(
    actorUserId: string,
    actorRole: UserRole,
    workflowId: string,
    meta: RequestMeta
  ): Promise<AgentWorkflowDTO> {
    const existing = await this.aiRepo.findWorkflowById(workflowId);
    if (!existing) throw new NotFoundError("AgentWorkflow");
    if (existing.initiatedByUserId !== actorUserId && actorRole === "CUSTOMER") {
      throw new ForbiddenError("Not authorized to retry this workflow");
    }

    const engineRes = await this.aiClient.retryWorkflow(workflowId, meta.correlationId);
    const updated = await this.aiRepo.updateWorkflow(workflowId, {
      currentStep: engineRes.currentStep,
      status: engineRes.status,
      proposedAction: engineRes.proposedAction,
      riskSummary: engineRes.riskSummary,
      errorMessage: engineRes.errorMessage,
      checkpointVersion: engineRes.checkpointVersion,
      checkpoints: engineRes.checkpoints,
    });

    await this.authRepo.insertAuditLog({
      correlationId: meta.correlationId,
      actorUserId,
      actorRole,
      action: "AGENT_WORKFLOW_RETRIED",
      resourceType: "AGENT_WORKFLOW",
      resourceId: workflowId,
      afterState: { status: updated.status, checkpointVersion: updated.checkpointVersion },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return toAgentWorkflowDTO(updated);
  }

  async decideAndExecuteWorkflow(
    actorUserId: string,
    actorRole: UserRole,
    workflowId: string,
    input: { decision: "APPROVED" | "REJECTED"; decisionNotes?: string },
    meta: RequestMeta
  ): Promise<AgentWorkflowDTO> {
    const existing = await this.aiRepo.findWorkflowById(workflowId);
    if (!existing) throw new NotFoundError("AgentWorkflow");
    if (existing.status !== "AWAITING_APPROVAL") {
      throw new BusinessRuleError(
        "WORKFLOW_NOT_AWAITING_APPROVAL",
        `Workflow is in state ${existing.status}`
      );
    }

    const engineRes = await this.aiClient.decideWorkflow(
      workflowId,
      {
        decision: input.decision,
        reviewerUserId: actorUserId,
        decisionNotes: input.decisionNotes,
      },
      meta.correlationId
    );

    let finalStatus = engineRes.status;
    let finalStep = engineRes.currentStep;
    const checkpoints = [...engineRes.checkpoints];
    let checkpointVersion = engineRes.checkpointVersion;

    if (input.decision === "APPROVED" && existing.targetResourceId) {
      if (existing.workflowType === "FREEZE_WALLET") {
        await this.ledgerRepo.updateWalletStatus(existing.targetResourceId, "FROZEN");
      } else if (existing.workflowType === "UNFREEZE_WALLET") {
        await this.ledgerRepo.updateWalletStatus(existing.targetResourceId, "ACTIVE");
      } else if (existing.workflowType === "ESCALATE_RISK_ALERT") {
        await this.riskRepo.updateAlert(existing.targetResourceId, {
          status: "ESCALATED",
          assignedAnalystId: actorUserId,
        });
      } else if (existing.workflowType === "RESOLVE_DISPUTE") {
        await this.opsRepo.updateDispute(existing.targetResourceId, {
          status: "UNDER_REVIEW",
          assignedToUserId: actorUserId,
          resolutionNotes: input.decisionNotes ?? "Escalated via approved agent workflow",
        });
      }
      finalStatus = "EXECUTED";
      finalStep = "ACTION_EXECUTED";
      checkpointVersion += 1;
      checkpoints.push({
        checkpointVersion,
        stepName: "ACTION_EXECUTED",
        createdAt: new Date().toISOString(),
      });
    }

    const updated = await this.aiRepo.updateWorkflow(workflowId, {
      currentStep: finalStep,
      status: finalStatus,
      approvalDecision: engineRes.approvalDecision,
      reviewerUserId: actorUserId,
      decisionNotes: input.decisionNotes ?? null,
      checkpointVersion,
      checkpoints,
    });

    await this.authRepo.insertAuditLog({
      correlationId: meta.correlationId,
      actorUserId,
      actorRole,
      action: `AGENT_WORKFLOW_${input.decision}`,
      resourceType: "AGENT_WORKFLOW",
      resourceId: workflowId,
      afterState: {
        status: updated.status,
        targetResourceId: updated.targetResourceId,
        decision: input.decision,
      },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return toAgentWorkflowDTO(updated);
  }

  async listWorkflows(actorUserId: string, actorRole: UserRole): Promise<AgentWorkflowDTO[]> {
    const items = await this.aiRepo.listWorkflows({
      initiatedByUserId: actorRole === "CUSTOMER" ? actorUserId : undefined,
    });
    return items.map(toAgentWorkflowDTO);
  }

  async getWorkflow(
    actorUserId: string,
    actorRole: UserRole,
    workflowId: string
  ): Promise<AgentWorkflowDTO> {
    const wf = await this.aiRepo.findWorkflowById(workflowId);
    if (!wf) throw new NotFoundError("AgentWorkflow");
    if (actorRole === "CUSTOMER" && wf.initiatedByUserId !== actorUserId) {
      throw new ForbiddenError("Not authorized to view this workflow");
    }
    return toAgentWorkflowDTO(wf);
  }
}
