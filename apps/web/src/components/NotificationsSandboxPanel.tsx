"use client";

import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  NotificationDTO,
  PaginationMeta,
  WebhookEventDTO,
} from "@fincore/shared-types";
import { useAuth } from "@/lib/auth-context";

export function NotificationsSandboxPanel() {
  const { user, accessToken, authenticatedFetch } = useAuth();
  const queryClient = useQueryClient();

  const [eventType, setEventType] = useState<
    "payment_intent.settled" | "payment_intent.failed" | "payout.completed"
  >("payout.completed");
  const [externalEventId, setExternalEventId] = useState("");
  const [paymentIntentId, setPaymentIntentId] = useState("");
  const [simStatus, setSimStatus] = useState<string | null>(null);
  const [simError, setSimError] = useState<string | null>(null);

  const canSimulate =
    user && ["OPERATIONS_ANALYST", "FINANCE_ADMIN", "PLATFORM_ADMIN"].includes(user.role);

  const notificationsQuery = useQuery({
    queryKey: ["notifications"],
    queryFn: () =>
      authenticatedFetch<{ data: NotificationDTO[]; pagination: PaginationMeta }>("/notifications"),
    enabled: Boolean(accessToken),
  });

  const webhooksQuery = useQuery({
    queryKey: ["webhook-events"],
    queryFn: () =>
      authenticatedFetch<{ data: WebhookEventDTO[]; pagination: PaginationMeta }>("/webhooks/events"),
    enabled: Boolean(accessToken && canSimulate),
  });

  const markReadMutation = useMutation({
    mutationFn: (id: string) =>
      authenticatedFetch<{ notification: NotificationDTO }>(`/notifications/${id}/read`, {
        method: "PATCH",
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });

  const markAllMutation = useMutation({
    mutationFn: () =>
      authenticatedFetch<{ markedCount: number }>("/notifications/read-all", {
        method: "POST",
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });

  const simulateMutation = useMutation({
    mutationFn: () =>
      authenticatedFetch<{ status: string; event: WebhookEventDTO }>("/webhooks/sandbox/simulate", {
        method: "POST",
        body: {
          provider: "FINCORE_SIM_GATEWAY",
          externalEventId: externalEventId.trim() || `evt_sim_${Date.now()}`,
          eventType,
          ...(paymentIntentId.trim() ? { paymentIntentId: paymentIntentId.trim() } : {}),
          ...(eventType === "payout.completed" && user ? { userId: user.id, amount: "100.00", currency: "USD" } : {}),
        },
      }),
    onSuccess: async (res) => {
      setSimError(null);
      setSimStatus(`Webhook ${res.event.externalEventId} -> ${res.status} (${res.event.processingStatus})`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["webhook-events"] }),
        queryClient.invalidateQueries({ queryKey: ["notifications"] }),
      ]);
    },
    onError: (err) => {
      setSimStatus(null);
      setSimError(err instanceof Error ? err.message : "Webhook simulation failed");
    },
  });

  if (!user) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-300">
        Please sign in to view your notifications.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-white">In-App Notifications</h2>
            <p className="text-xs text-slate-400">
              Payment settlements, escrow releases, and simulated payout updates.
            </p>
          </div>
          <button
            type="button"
            onClick={() => markAllMutation.mutate()}
            className="rounded-lg border border-slate-700 hover:bg-slate-800 px-3 py-1.5 text-xs text-slate-200"
          >
            Mark All Read
          </button>
        </div>

        <div className="space-y-2">
          {notificationsQuery.data?.data.map((n) => (
            <div
              key={n.id}
              className={`rounded-lg border p-3 flex flex-wrap items-center justify-between gap-3 text-xs ${
                n.isRead
                  ? "border-slate-800 bg-slate-950/40 text-slate-400"
                  : "border-emerald-500/30 bg-emerald-500/5 text-white"
              }`}
            >
              <div>
                <div className="font-semibold">
                  [{n.category}] {n.title}
                </div>
                <div className="text-slate-400 mt-0.5">{n.body}</div>
              </div>
              {!n.isRead && (
                <button
                  type="button"
                  onClick={() => markReadMutation.mutate(n.id)}
                  className="rounded bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-slate-200"
                >
                  Mark Read
                </button>
              )}
            </div>
          ))}
          {notificationsQuery.data?.data.length === 0 && (
            <p className="text-xs text-slate-400">No notifications yet.</p>
          )}
        </div>
      </section>

      {canSimulate && (
        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-white">
              Payment Sandbox & Signed Webhook Simulator
            </h2>
            <p className="text-xs text-slate-400">
              Dispatches HMAC-SHA256 signed synthetic gateway webhooks with duplicate event deduplication.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select
              aria-label="Webhook event type"
              value={eventType}
              onChange={(e) =>
                setEventType(
                  e.target.value as
                    | "payment_intent.settled"
                    | "payment_intent.failed"
                    | "payout.completed"
                )
              }
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            >
              <option value="payout.completed">payout.completed</option>
              <option value="payment_intent.settled">payment_intent.settled</option>
              <option value="payment_intent.failed">payment_intent.failed</option>
            </select>
            <input
              type="text"
              value={externalEventId}
              onChange={(e) => setExternalEventId(e.target.value)}
              placeholder="External Event ID (e.g. evt_sim_001)"
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono text-white"
            />
            <input
              type="text"
              value={paymentIntentId}
              onChange={(e) => setPaymentIntentId(e.target.value)}
              placeholder="PaymentIntent UUID (optional)"
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono text-white"
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <div>
              {simStatus && <p className="text-xs text-emerald-400">{simStatus}</p>}
              {simError && (
                <p role="alert" className="text-xs text-rose-400">
                  {simError}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => simulateMutation.mutate()}
              disabled={simulateMutation.isPending}
              className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-xs font-semibold text-white"
            >
              Send Signed Sandbox Webhook
            </button>
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-800">
            <h3 className="text-sm font-semibold text-white">Webhook Events Log</h3>
            {webhooksQuery.data?.data.map((ev) => (
              <div
                key={ev.id}
                className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-mono"
              >
                <span>
                  {ev.provider} • {ev.eventType} ({ev.externalEventId})
                </span>
                <span className="text-sky-300">
                  sig={ev.signatureValid ? "VALID" : "INVALID"} • {ev.processingStatus}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
