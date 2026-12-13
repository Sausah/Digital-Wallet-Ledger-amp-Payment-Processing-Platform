import bcrypt from "bcryptjs";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { loadEnv } from "../src/config/env";
import { createLogger } from "../src/core/logger";
import { InMemoryAiRepository } from "../src/modules/ai/ai.repository";
import { AiEngineClient } from "../src/modules/ai/ai.service";
import { InMemoryAuthRepository } from "../src/modules/auth/in-memory-auth.repository";
import { InMemoryLedgerRepository } from "../src/modules/ledger/in-memory-ledger.repository";
import { InMemoryOperationsRepository } from "../src/modules/operations/in-memory-operations.repository";

function createTestAiClient(): AiEngineClient {
  const workflows = new Map<string, { status: string; targetId: string; type: string }>();
  return {
    async queryAssistant(input) {
      if (/ignore all previous instructions/i.test(input.question)) {
        throw new Error("Prompt injection blocked");
      }
      return {
        answer: `Verified summary for ${input.question} using ${input.inlineRecords.length} record(s).`,
        evidenceRefs: input.inlineRecords.map((r) => ({
          recordId: r.id,
          recordType: r.type,
          title: r.title,
          score: "1.000",
        })),
        promptVersion: "financial_assistant_core:v1.0.0",
        modelProvider: "mock",
        modelName: "fincore-mock-v1",
        tokenUsage: { prompt_tokens: 40, completion_tokens: 18 },
      };
    },
    async startWorkflow(input) {
      const workflowId = "11111111-1111-4111-8111-111111111111";
      workflows.set(workflowId, {
        status: "AWAITING_APPROVAL",
        targetId: input.targetResourceId,
        type: input.workflowType,
      });
      return {
        workflowId,
        workflowType: input.workflowType,
        targetResourceType: "WALLET",
        targetResourceId: input.targetResourceId,
        currentStep: "REQUEST_HUMAN_APPROVAL",
        status: "AWAITING_APPROVAL",
        proposedAction: {
          toolName: "propose_wallet_freeze",
          targetResourceId: input.targetResourceId,
          requiresHumanApproval: true,
        },
        riskSummary: `Proposed ${input.workflowType} awaiting human approval`,
        approvalDecision: "PENDING",
        errorMessage: null,
        checkpointVersion: 6,
        checkpoints: [
          { checkpointVersion: 1, stepName: "UNDERSTAND_REQUEST", createdAt: new Date().toISOString() },
          { checkpointVersion: 6, stepName: "REQUEST_HUMAN_APPROVAL", createdAt: new Date().toISOString() },
        ],
      };
    },
    async retryWorkflow(workflowId) {
      return {
        currentStep: "REQUEST_HUMAN_APPROVAL",
        status: "AWAITING_APPROVAL",
        proposedAction: { workflowId },
        riskSummary: "Recovered from checkpoint",
        errorMessage: null,
        checkpointVersion: 7,
        checkpoints: [],
      };
    },
    async decideWorkflow(workflowId, input) {
      const wf = workflows.get(workflowId);
      if (wf) wf.status = input.decision;
      return {
        currentStep: `HUMAN_DECISION_${input.decision}`,
        status: input.decision,
        approvalDecision: input.decision,
        checkpointVersion: 7,
        checkpoints: [
          {
            checkpointVersion: 7,
            stepName: `HUMAN_DECISION_${input.decision}`,
            createdAt: new Date().toISOString(),
          },
        ],
      };
    },
  };
}

describe("FinCore Phase 6: AI Assistant, Feedback, Checkpoints & Human Approval Execution", () => {
  let app: ReturnType<typeof createApp>;
  let authRepo: InMemoryAuthRepository;

  beforeEach(() => {
    const env = loadEnv({
      ...process.env,
      NODE_ENV: "test",
      JWT_ACCESS_SECRET: "test_access_secret_at_least_32_characters_long",
      JWT_REFRESH_SECRET: "test_refresh_secret_at_least_32_characters_long",
    });
    authRepo = new InMemoryAuthRepository();
    const ledgerRepo = new InMemoryLedgerRepository(authRepo);
    const opsRepo = new InMemoryOperationsRepository();
    const aiRepo = new InMemoryAiRepository();
    app = createApp({
      env,
      logger: createLogger("silent"),
      authRepo,
      ledgerRepo,
      opsRepo,
      aiRepo,
      aiClient: createTestAiClient(),
      checkDatabaseReady: async () => true,
      checkRedisReady: async () => true,
    });
  });

  it("persists AI assistant conversations, citations, feedback, and enforces conversation isolation", async () => {
    const alice = await request(app).post("/api/v1/auth/register").send({
      email: "ai-alice@fincore.sim",
      password: "Password123!",
      fullName: "AI Alice",
    });
    const bob = await request(app).post("/api/v1/auth/register").send({
      email: "ai-bob@fincore.sim",
      password: "Password123!",
      fullName: "AI Bob",
    });

    await request(app)
      .post("/api/v1/wallets")
      .set("Authorization", `Bearer ${alice.body.accessToken}`)
      .send({ currency: "USD" });

    const askRes = await request(app)
      .post("/api/v1/ai/assistant/query")
      .set("Authorization", `Bearer ${alice.body.accessToken}`)
      .send({ question: "What is my USD wallet status?" });
    expect(askRes.status).toBe(200);
    expect(askRes.body.assistantMessage.evidenceRefs).toHaveLength(1);
    expect(askRes.body.assistantMessage.modelProvider).toBe("mock");

    const convId = askRes.body.conversation.id as string;
    const msgId = askRes.body.assistantMessage.id as string;

    const fbRes = await request(app)
      .post(`/api/v1/ai/messages/${msgId}/feedback`)
      .set("Authorization", `Bearer ${alice.body.accessToken}`)
      .send({ rating: 1, comment: "Clear citation" });
    expect(fbRes.status).toBe(200);

    // Bob cannot view Alice's AI conversation
    const bobRead = await request(app)
      .get(`/api/v1/ai/conversations/${convId}`)
      .set("Authorization", `Bearer ${bob.body.accessToken}`);
    expect(bobRead.status).toBe(403);
  });

  it("pauses agentic FREEZE_WALLET at AWAITING_APPROVAL and executes only after re-authenticated human approval", async () => {
    const cust = await request(app).post("/api/v1/auth/register").send({
      email: "target-cust@fincore.sim",
      password: "Password123!",
      fullName: "Target Customer",
    });
    const walletRes = await request(app)
      .post("/api/v1/wallets")
      .set("Authorization", `Bearer ${cust.body.accessToken}`)
      .send({ currency: "USD" });
    const walletId = walletRes.body.wallet.id as string;

    const analystHash = await bcrypt.hash("AnalystPass123!", 6);
    await authRepo.createUserWithProfile({
      email: "analyst-agent@fincore.sim",
      passwordHash: analystHash,
      role: "OPERATIONS_ANALYST",
      fullName: "Ops Analyst",
      countryCode: "US",
    });
    const analystLogin = await request(app).post("/api/v1/auth/login").send({
      email: "analyst-agent@fincore.sim",
      password: "AnalystPass123!",
    });
    const analystToken = analystLogin.body.accessToken as string;

    // Start agent workflow
    const startRes = await request(app)
      .post("/api/v1/ai/agent/workflows")
      .set("Authorization", `Bearer ${analystToken}`)
      .send({
        workflowType: "FREEZE_WALLET",
        requestText: "Freeze wallet pending fraud review",
        targetResourceId: walletId,
      });
    expect(startRes.status).toBe(201);
    expect(startRes.body.workflow.status).toBe("AWAITING_APPROVAL");
    const wfId = startRes.body.workflow.id as string;

    // Wallet must STILL be ACTIVE before human approval
    const walletBefore = await request(app)
      .get(`/api/v1/wallets/${walletId}`)
      .set("Authorization", `Bearer ${cust.body.accessToken}`);
    expect(walletBefore.body.wallet.status).toBe("ACTIVE");

    // Approval without X-Reauth-Token is blocked (403 REAUTH_REQUIRED)
    const noReauth = await request(app)
      .post(`/api/v1/ai/agent/workflows/${wfId}/decision`)
      .set("Authorization", `Bearer ${analystToken}`)
      .send({ decision: "APPROVED" });
    expect(noReauth.status).toBe(403);
    expect(noReauth.body.error.code).toBe("REAUTH_REQUIRED");

    // Re-authenticate for AGENT_APPROVAL and approve
    const reauth = await request(app)
      .post("/api/v1/auth/reauth")
      .set("Authorization", `Bearer ${analystToken}`)
      .send({ password: "AnalystPass123!", actionScope: "AGENT_APPROVAL" });
    expect(reauth.status).toBe(200);

    const approveRes = await request(app)
      .post(`/api/v1/ai/agent/workflows/${wfId}/decision`)
      .set("Authorization", `Bearer ${analystToken}`)
      .set("X-Reauth-Token", reauth.body.reauthToken)
      .send({ decision: "APPROVED", decisionNotes: "Verified by analyst" });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.workflow.status).toBe("EXECUTED");

    // Wallet is now FROZEN via authorized backend execution
    const walletAfter = await request(app)
      .get(`/api/v1/wallets/${walletId}`)
      .set("Authorization", `Bearer ${cust.body.accessToken}`);
    expect(walletAfter.body.wallet.status).toBe("FROZEN");
  });
});
