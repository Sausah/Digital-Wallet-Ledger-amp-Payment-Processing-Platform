"use client";

import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CreateDisputeSchema,
  DisputeDTO,
  PaginationMeta,
  ReconciliationRunDTO,
} from "@fincore/shared-types";
import { useAuth } from "@/lib/auth-context";

export function DisputesPanel() {
  const { user, accessToken, authenticatedFetch } = useAuth();
  const queryClient = useQueryClient();

  const [transactionId, setTransactionId] = useState("");
  const [reasonCode, setReasonCode] = useState("UNAUTHORIZED_TX");
  const [notes, setNotes] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const disputesQuery = useQuery({
    queryKey: ["disputes"],
    queryFn: () =>
      authenticatedFetch<{ data: DisputeDTO[]; pagination: PaginationMeta }>("/disputes"),
    enabled: Boolean(accessToken),
  });

  const openMutation = useMutation({
    mutationFn: async () => {
      const parsed = CreateDisputeSchema.safeParse({
        transactionId: transactionId.trim(),
        reasonCode,
        evidence: notes.trim() ? { customerNote: notes.trim() } : {},
      });
      if (!parsed.success) {
        throw new Error(parsed.error.issues[0]?.message ?? "Invalid dispute details");
      }
      return authenticatedFetch<{ dispute: DisputeDTO }>("/disputes", {
        method: "POST",
        body: parsed.data,
      });
    },
    onSuccess: async () => {
      setErrorMsg(null);
      setTransactionId("");
      setNotes("");
      await queryClient.invalidateQueries({ queryKey: ["disputes"] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : "Failed to open dispute");
    },
  });

  if (!user) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-300">
        Please sign in to manage transaction disputes.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
        <h2 className="text-lg font-semibold text-white">Open Transaction Dispute</h2>
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            openMutation.mutate();
          }}
          className="grid grid-cols-1 sm:grid-cols-2 gap-4"
        >
          <div>
            <label htmlFor="disp-tx" className="block text-xs font-medium text-slate-300 mb-1">
              Ledger Transaction UUID
            </label>
            <input
              id="disp-tx"
              type="text"
              value={transactionId}
              onChange={(e) => setTransactionId(e.target.value)}
              placeholder="Transaction UUID"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white"
            />
          </div>
          <div>
            <label htmlFor="disp-reason" className="block text-xs font-medium text-slate-300 mb-1">
              Reason Code
            </label>
            <select
              id="disp-reason"
              value={reasonCode}
              onChange={(e) => setReasonCode(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            >
              <option value="UNAUTHORIZED_TX">UNAUTHORIZED_TX</option>
              <option value="DUPLICATE_CHARGE">DUPLICATE_CHARGE</option>
              <option value="SERVICE_NOT_RECEIVED">SERVICE_NOT_RECEIVED</option>
              <option value="AMOUNT_INCORRECT">AMOUNT_INCORRECT</option>
              <option value="OTHER">OTHER</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="disp-notes" className="block text-xs font-medium text-slate-300 mb-1">
              Evidence Notes
            </label>
            <input
              id="disp-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Describe the discrepancy"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          {errorMsg && (
            <p role="alert" className="sm:col-span-2 text-xs text-rose-400">
              {errorMsg}
            </p>
          )}
          <div className="sm:col-span-2 flex justify-end">
            <button
              type="submit"
              disabled={openMutation.isPending}
              className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              Submit Dispute
            </button>
          </div>
        </form>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-3">
        <h2 className="text-lg font-semibold text-white">Dispute Queue</h2>
        <div className="space-y-2">
          {disputesQuery.data?.data.map((d) => (
            <div
              key={d.id}
              className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <div className="font-mono">
                <span className="text-amber-300">{d.reasonCode}</span> • tx={d.transactionId.slice(0, 8)}
              </div>
              <div className="text-sky-300 font-mono">{d.status}</div>
            </div>
          ))}
          {disputesQuery.data?.data.length === 0 && (
            <p className="text-xs text-slate-400">No disputes filed.</p>
          )}
        </div>
      </section>
    </div>
  );
}

export function ReconciliationPanel() {
  const { user, accessToken, authenticatedFetch } = useAuth();
  const queryClient = useQueryClient();

  const [runDate, setRunDate] = useState(new Date().toISOString().slice(0, 10));
  const [batchJson, setBatchJson] = useState("[]");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canRecon =
    user && ["OPERATIONS_ANALYST", "FINANCE_ADMIN", "PLATFORM_ADMIN"].includes(user.role);

  const runsQuery = useQuery({
    queryKey: ["reconciliation-runs"],
    queryFn: () =>
      authenticatedFetch<{ data: ReconciliationRunDTO[]; pagination: PaginationMeta }>(
        "/reconciliation/runs"
      ),
    enabled: Boolean(accessToken && canRecon),
  });

  const runMutation = useMutation({
    mutationFn: async () => {
      const externalRecords = JSON.parse(batchJson) as Array<{
        externalReference: string;
        amount: string;
        currency: "USD" | "EUR" | "GBP";
      }>;
      return authenticatedFetch<{ run: ReconciliationRunDTO }>("/reconciliation/runs", {
        method: "POST",
        body: {
          runDate,
          sourceName: "SYNTHETIC_GATEWAY_BATCH",
          externalRecords,
        },
      });
    },
    onSuccess: async () => {
      setErrorMsg(null);
      await queryClient.invalidateQueries({ queryKey: ["reconciliation-runs"] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : "Reconciliation failed");
    },
  });

  if (!canRecon) {
    return (
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-6 text-sm text-amber-200">
        Access restricted: Operations Analyst or Finance Admin role required.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
        <h2 className="text-lg font-semibold text-white">Execute Payment Reconciliation</h2>
        <div className="grid grid-cols-1 gap-4">
          <div>
            <label htmlFor="recon-date" className="block text-xs font-medium text-slate-300 mb-1">
              Settlement Date (YYYY-MM-DD)
            </label>
            <input
              id="recon-date"
              type="text"
              value={runDate}
              onChange={(e) => setRunDate(e.target.value)}
              className="w-48 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white"
            />
          </div>
          <div>
            <label htmlFor="recon-json" className="block text-xs font-medium text-slate-300 mb-1">
              External Settlement Records JSON
            </label>
            <textarea
              id="recon-json"
              rows={4}
              value={batchJson}
              onChange={(e) => setBatchJson(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono text-white"
            />
          </div>
          {errorMsg && (
            <p role="alert" className="text-xs text-rose-400">
              {errorMsg}
            </p>
          )}
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => runMutation.mutate()}
              disabled={runMutation.isPending}
              className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-sm font-semibold text-white"
            >
              Run Reconciliation
            </button>
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-3">
        <h2 className="text-lg font-semibold text-white">Reconciliation History</h2>
        <div className="space-y-2">
          {runsQuery.data?.data.map((run) => (
            <div
              key={run.id}
              className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 flex flex-wrap items-center justify-between gap-2 text-xs font-mono"
            >
              <div>
                {run.runDate} • {run.sourceName}
              </div>
              <div className="text-slate-300">
                matched={run.matchedCount} • discrepancies={run.discrepancyCount} • total={run.totalRecords}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
