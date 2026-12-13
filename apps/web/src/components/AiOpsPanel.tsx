"use client";

import React, { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AgentWorkflowDTO,
  AiConversationDTO,
  AiMessageDTO,
} from "@fincore/shared-types";
import { useAuth } from "@/lib/auth-context";

export function AiOpsPanel() {
  const { user, accessToken, authenticatedFetch } = useAuth();
  const queryClient = useQueryClient();

  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [assistantError, setAssistantError] = useState<string | null>(null);
  const [isQuerying, setIsQuerying] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const [wfType, setWfType] = useState<"FREEZE_WALLET" | "ESCALATE_RISK_ALERT">("FREEZE_WALLET");
  const [targetId, setTargetId] = useState("");
  const [requestText, setRequestText] = useState("");
  const [reauthPassword, setReauthPassword] = useState("");
  const [wfError, setWfError] = useState<string | null>(null);

  const isStaff =
    user &&
    ["OPERATIONS_ANALYST", "FINANCE_ADMIN", "PLATFORM_ADMIN", "SUPPORT_AGENT"].includes(user.role);
  const canApprove =
    user && ["OPERATIONS_ANALYST", "FINANCE_ADMIN", "PLATFORM_ADMIN"].includes(user.role);

  const convListQuery = useQuery({
    queryKey: ["ai-conversations"],
    queryFn: () => authenticatedFetch<{ data: AiConversationDTO[] }>("/ai/conversations"),
    enabled: Boolean(accessToken),
  });

  const activeConvQuery = useQuery({
    queryKey: ["ai-conversation", activeConvId],
    queryFn: () =>
      authenticatedFetch<{ conversation: AiConversationDTO }>(`/ai/conversations/${activeConvId}`),
    enabled: Boolean(accessToken && activeConvId),
  });

  const workflowsQuery = useQuery({
    queryKey: ["agent-workflows"],
    queryFn: () => authenticatedFetch<{ data: AgentWorkflowDTO[] }>("/ai/agent/workflows"),
    enabled: Boolean(accessToken && isStaff),
  });

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim()) return;
    setAssistantError(null);
    setIsQuerying(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await authenticatedFetch<{
        conversation: AiConversationDTO;
        assistantMessage: AiMessageDTO;
      }>("/ai/assistant/query", {
        method: "POST",
        signal: controller.signal,
        body: {
          conversationId: activeConvId ?? undefined,
          question: question.trim(),
        },
      });
      setActiveConvId(res.conversation.id);
      setQuestion("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["ai-conversations"] }),
        queryClient.setQueryData(["ai-conversation", res.conversation.id], {
          conversation: res.conversation,
        }),
      ]);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setAssistantError("Request cancelled.");
      } else {
        setAssistantError(err instanceof Error ? err.message : "Assistant query failed");
      }
    } finally {
      setIsQuerying(false);
      abortRef.current = null;
    }
  };

  const feedbackMutation = useMutation({
    mutationFn: ({ messageId, rating }: { messageId: string; rating: 1 | -1 }) =>
      authenticatedFetch<{ status: string }>(`/ai/messages/${messageId}/feedback`, {
        method: "POST",
        body: { rating },
      }),
  });

  const startWorkflowMutation = useMutation({
    mutationFn: () =>
      authenticatedFetch<{ workflow: AgentWorkflowDTO }>("/ai/agent/workflows", {
        method: "POST",
        body: {
          workflowType: wfType,
          targetResourceId: targetId.trim(),
          requestText: requestText.trim() || `Review and ${wfType.toLowerCase()}`,
        },
      }),
    onSuccess: async () => {
      setWfError(null);
      setTargetId("");
      setRequestText("");
      await queryClient.invalidateQueries({ queryKey: ["agent-workflows"] });
    },
    onError: (err) => {
      setWfError(err instanceof Error ? err.message : "Failed to start workflow");
    },
  });

  const decideMutation = useMutation({
    mutationFn: async ({
      workflowId,
      decision,
    }: {
      workflowId: string;
      decision: "APPROVED" | "REJECTED";
    }) => {
      const reauth = await authenticatedFetch<{ reauthToken: string }>("/auth/reauth", {
        method: "POST",
        body: { password: reauthPassword, actionScope: "AGENT_APPROVAL" },
      });
      return authenticatedFetch<{ workflow: AgentWorkflowDTO }>(
        `/ai/agent/workflows/${workflowId}/decision`,
        {
          method: "POST",
          reauthToken: reauth.reauthToken,
          body: { decision, decisionNotes: `${decision} via Ops Console` },
        }
      );
    },
    onSuccess: async () => {
      setWfError(null);
      await queryClient.invalidateQueries({ queryKey: ["agent-workflows"] });
    },
    onError: (err) => {
      setWfError(err instanceof Error ? err.message : "Approval failed");
    },
  });

  if (!user) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-300">
        Please sign in to use the FinCore AI Financial Assistant.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-white">FinCore AI Financial Assistant</h2>
            <p className="text-xs text-slate-400">
              Grounded strictly in your authorized FinCore records with evidence citations and prompt-injection defense.
            </p>
          </div>
          <select
            aria-label="Conversation history"
            value={activeConvId ?? ""}
            onChange={(e) => setActiveConvId(e.target.value || null)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
          >
            <option value="">New Conversation</option>
            {convListQuery.data?.data.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-3 max-h-80 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/70 p-4">
          {activeConvQuery.data?.conversation.messages?.map((m) => (
            <div
              key={m.id}
              className={`rounded-lg p-3 text-xs ${
                m.role === "USER"
                  ? "bg-slate-800/70 text-white ml-8"
                  : "bg-emerald-950/30 border border-emerald-500/20 text-slate-200 mr-8"
              }`}
            >
              <div className="font-semibold text-[10px] uppercase text-slate-400 mb-1">
                {m.role} {m.modelProvider ? `• ${m.modelProvider}:${m.modelName}` : ""}
              </div>
              <p className="whitespace-pre-wrap">{m.content}</p>
              {m.evidenceRefs.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {m.evidenceRefs.map((ref) => (
                    <span
                      key={ref.recordId}
                      className="rounded bg-slate-900 border border-slate-700 px-2 py-0.5 text-[10px] font-mono text-sky-300"
                    >
                      [{ref.recordType}] {ref.title}
                    </span>
                  ))}
                </div>
              )}
              {m.role === "ASSISTANT" && (
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    onClick={() => feedbackMutation.mutate({ messageId: m.id, rating: 1 })}
                    className="rounded border border-slate-700 px-2 py-0.5 text-[10px] text-slate-300 hover:bg-slate-800"
                  >
                    Helpful (+1)
                  </button>
                  <button
                    type="button"
                    onClick={() => feedbackMutation.mutate({ messageId: m.id, rating: -1 })}
                    className="rounded border border-slate-700 px-2 py-0.5 text-[10px] text-slate-300 hover:bg-slate-800"
                  >
                    Not Helpful (-1)
                  </button>
                </div>
              )}
            </div>
          ))}
          {(!activeConvQuery.data?.conversation.messages ||
            activeConvQuery.data.conversation.messages.length === 0) && (
            <p className="text-xs text-slate-400">
              Ask about your wallet balances, recent transactions, or FinCore ledger policies.
            </p>
          )}
        </div>

        <form onSubmit={handleAsk} className="flex flex-wrap gap-2">
          <input
            type="text"
            aria-label="Ask FinCore Assistant"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Summarize my wallet balances and reversal policy..."
            className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
          {isQuerying ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="rounded-lg bg-rose-600 hover:bg-rose-500 px-4 py-2 text-sm font-semibold text-white"
            >
              Cancel
            </button>
          ) : (
            <button
              type="submit"
              disabled={!question.trim()}
              className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              Ask Assistant
            </button>
          )}
        </form>
        {assistantError && (
          <p role="alert" className="text-xs text-rose-400">
            {assistantError}
          </p>
        )}
      </section>

      {isStaff && (
        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-white">
              Agentic Operations Workflow (Human-in-the-Loop Approval)
            </h2>
            <p className="text-xs text-slate-400">
              Stateful checkpointed workflow. Consequential actions pause at AWAITING_APPROVAL until an authorized reviewer approves with X-Reauth-Token.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select
              aria-label="Workflow type"
              value={wfType}
              onChange={(e) => setWfType(e.target.value as "FREEZE_WALLET" | "ESCALATE_RISK_ALERT")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            >
              <option value="FREEZE_WALLET">FREEZE_WALLET</option>
              <option value="ESCALATE_RISK_ALERT">ESCALATE_RISK_ALERT</option>
            </select>
            <input
              type="text"
              value={targetId}
              onChange={(e) => setTargetId(e.target.value)}
              placeholder="Target resource UUID"
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono text-white"
            />
            <input
              type="text"
              value={requestText}
              onChange={(e) => setRequestText(e.target.value)}
              placeholder="Operational rationale"
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            {canApprove && (
              <input
                type="password"
                value={reauthPassword}
                onChange={(e) => setReauthPassword(e.target.value)}
                placeholder="Reviewer password (for approval re-auth)"
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white w-72"
              />
            )}
            <button
              type="button"
              onClick={() => startWorkflowMutation.mutate()}
              disabled={!targetId.trim() || startWorkflowMutation.isPending}
              className="rounded-lg bg-sky-600 hover:bg-sky-500 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
            >
              Propose Agent Action
            </button>
          </div>

          {wfError && (
            <p role="alert" className="text-xs text-rose-400">
              {wfError}
            </p>
          )}

          <div className="space-y-2">
            {workflowsQuery.data?.data.map((wf) => (
              <div
                key={wf.id}
                className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <div className="font-mono text-white">
                    {wf.workflowType} • <span className="text-amber-300">{wf.status}</span> (step={wf.currentStep}, v{wf.checkpointVersion})
                  </div>
                  <div className="text-slate-400">{wf.riskSummary}</div>
                </div>
                {canApprove && wf.status === "AWAITING_APPROVAL" && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={!reauthPassword || decideMutation.isPending}
                      onClick={() =>
                        decideMutation.mutate({ workflowId: wf.id, decision: "APPROVED" })
                      }
                      className="rounded bg-emerald-600 hover:bg-emerald-500 px-2.5 py-1 text-white disabled:opacity-40"
                    >
                      Approve & Execute
                    </button>
                    <button
                      type="button"
                      disabled={!reauthPassword || decideMutation.isPending}
                      onClick={() =>
                        decideMutation.mutate({ workflowId: wf.id, decision: "REJECTED" })
                      }
                      className="rounded bg-rose-600 hover:bg-rose-500 px-2.5 py-1 text-white disabled:opacity-40"
                    >
                      Reject
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
