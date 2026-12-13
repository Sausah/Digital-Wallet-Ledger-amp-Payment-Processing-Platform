"use client";

import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CURRENCIES,
  CurrencyCode,
  FeePreviewDTO,
  PaginationMeta,
  RISK_ALERT_STATUSES,
  RiskAlertDTO,
  RiskAlertStatus,
  RiskEvaluationDTO,
} from "@fincore/shared-types";
import { useAuth } from "@/lib/auth-context";

export function RiskAnalyticsPanel() {
  const { user, accessToken, authenticatedFetch } = useAuth();
  const queryClient = useQueryClient();

  const [targetUserId, setTargetUserId] = useState("");
  const [targetWalletId, setTargetWalletId] = useState("");
  const [amount, setAmount] = useState("15000.00");
  const [currency, setCurrency] = useState<CurrencyCode>("USD");
  const [txCountLastHour, setTxCountLastHour] = useState("16");
  const [isNewCounterparty, setIsNewCounterparty] = useState(true);
  const [isCrossBorder, setIsCrossBorder] = useState(false);
  const [evalResult, setEvalResult] = useState<RiskEvaluationDTO | null>(null);
  const [feeGross, setFeeGross] = useState("1000.00");
  const [feeBps, setFeeBps] = useState("150");
  const [feeResult, setFeeResult] = useState<FeePreviewDTO | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isStaff =
    user &&
    ["SUPPORT_AGENT", "OPERATIONS_ANALYST", "FINANCE_ADMIN", "PLATFORM_ADMIN"].includes(user.role);
  const canEvaluate =
    user && ["OPERATIONS_ANALYST", "FINANCE_ADMIN", "PLATFORM_ADMIN"].includes(user.role);

  const alertsQuery = useQuery({
    queryKey: ["risk-alerts"],
    queryFn: () =>
      authenticatedFetch<{ data: RiskAlertDTO[]; pagination: PaginationMeta }>("/risk/alerts"),
    enabled: Boolean(accessToken && isStaff),
  });

  const evalMutation = useMutation({
    mutationFn: () =>
      authenticatedFetch<RiskEvaluationDTO>("/risk/evaluate", {
        method: "POST",
        body: {
          userId: targetUserId.trim() || user?.id,
          walletId: targetWalletId.trim() || user?.id,
          txType: "TRANSFER",
          amount,
          currency,
          txCountLastHour: Number(txCountLastHour),
          historicalAmounts: ["100.00", "125.00", "110.00"],
          isNewCounterparty,
          isCrossBorder,
        },
      }),
    onSuccess: async (res) => {
      setErrorMsg(null);
      setEvalResult(res);
      await queryClient.invalidateQueries({ queryKey: ["risk-alerts"] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : "Risk evaluation failed");
    },
  });

  const feeMutation = useMutation({
    mutationFn: () =>
      authenticatedFetch<FeePreviewDTO>("/risk/fees/preview", {
        method: "POST",
        body: {
          grossAmount: feeGross,
          feeBps: Number(feeBps),
          fixedFee: "0.3000",
        },
      }),
    onSuccess: (res) => {
      setErrorMsg(null);
      setFeeResult(res);
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : "Fee calculation failed");
    },
  });

  const triageMutation = useMutation({
    mutationFn: ({ alertId, status }: { alertId: string; status: RiskAlertStatus }) =>
      authenticatedFetch<{ alert: RiskAlertDTO }>(`/risk/alerts/${alertId}`, {
        method: "PATCH",
        body: { status },
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["risk-alerts"] });
    },
  });

  if (!isStaff) {
    return (
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-6 text-sm text-amber-200">
        Access restricted: Support, Analyst, or Admin role required.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
        <h2 className="text-lg font-semibold text-white">
          FastAPI Decimal Fee & Settlement Calculator
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label htmlFor="fee-gross" className="block text-xs font-medium text-slate-300 mb-1">
              Gross Amount
            </label>
            <input
              id="fee-gross"
              type="text"
              value={feeGross}
              onChange={(e) => setFeeGross(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white"
            />
          </div>
          <div>
            <label htmlFor="fee-bps" className="block text-xs font-medium text-slate-300 mb-1">
              Fee (bps)
            </label>
            <input
              id="fee-bps"
              type="number"
              value={feeBps}
              onChange={(e) => setFeeBps(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white"
            />
          </div>
          <div className="flex items-end">
            <button
              type="button"
              onClick={() => feeMutation.mutate()}
              disabled={feeMutation.isPending}
              className="w-full rounded-lg bg-sky-600 hover:bg-sky-500 px-4 py-2 text-sm font-semibold text-white"
            >
              Compute Decimal Fees
            </button>
          </div>
        </div>
        {feeResult && (
          <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs font-mono text-slate-200 flex flex-wrap gap-6">
            <span>Gross: {feeResult.grossAmount}</span>
            <span>Fee (+0.3000 fixed): {feeResult.feeAmount}</span>
            <span className="text-emerald-300">Net: {feeResult.netAmount}</span>
          </div>
        )}
      </section>

      {canEvaluate && (
        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
          <h2 className="text-lg font-semibold text-white">Transaction Risk Scoring Simulator</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="risk-amount" className="block text-xs font-medium text-slate-300 mb-1">
                Amount
              </label>
              <input
                id="risk-amount"
                type="text"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white"
              />
            </div>
            <div>
              <label htmlFor="risk-currency" className="block text-xs font-medium text-slate-300 mb-1">
                Currency
              </label>
              <select
                id="risk-currency"
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              >
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="risk-velocity" className="block text-xs font-medium text-slate-300 mb-1">
                Tx Count (1h)
              </label>
              <input
                id="risk-velocity"
                type="number"
                value={txCountLastHour}
                onChange={(e) => setTxCountLastHour(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white"
              />
            </div>
            <div>
              <label htmlFor="risk-uid" className="block text-xs font-medium text-slate-300 mb-1">
                User UUID (optional)
              </label>
              <input
                id="risk-uid"
                type="text"
                value={targetUserId}
                onChange={(e) => setTargetUserId(e.target.value)}
                placeholder="Defaults to current user"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono text-white"
              />
            </div>
            <div>
              <label htmlFor="risk-wid" className="block text-xs font-medium text-slate-300 mb-1">
                Wallet UUID (optional)
              </label>
              <input
                id="risk-wid"
                type="text"
                value={targetWalletId}
                onChange={(e) => setTargetWalletId(e.target.value)}
                placeholder="Defaults to current user UUID"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono text-white"
              />
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-300 pt-5">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={isNewCounterparty}
                  onChange={(e) => setIsNewCounterparty(e.target.checked)}
                />
                New Counterparty
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={isCrossBorder}
                  onChange={(e) => setIsCrossBorder(e.target.checked)}
                />
                Cross-Border
              </label>
            </div>
          </div>
          {errorMsg && (
            <p role="alert" className="text-xs text-rose-400">
              {errorMsg}
            </p>
          )}
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => evalMutation.mutate()}
              disabled={evalMutation.isPending}
              className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-sm font-semibold text-white"
            >
              Evaluate Risk Score
            </button>
          </div>
          {evalResult && (
            <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-4 text-xs space-y-2">
              <div className="font-mono text-white">
                Score: <strong>{evalResult.riskScore}</strong> • Severity:{" "}
                <span className="text-amber-300">{evalResult.severity}</span> • Action:{" "}
                {evalResult.recommendedAction}
              </div>
              {evalResult.triggers.map((t) => (
                <div key={t.ruleCode} className="text-slate-400">
                  [{t.ruleCode} +{t.weight}] {t.detail}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-3">
        <h2 className="text-lg font-semibold text-white">Risk Alerts Triage Queue</h2>
        <div className="space-y-2">
          {alertsQuery.data?.data.map((alert) => (
            <div
              key={alert.id}
              className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
            >
              <div>
                <div className="font-mono text-white">
                  <span className="text-amber-300">{alert.severity}</span> ({alert.riskScore}) •{" "}
                  {alert.alertType}
                </div>
                <div className="text-slate-400">Status: {alert.status}</div>
              </div>
              {canEvaluate && (
                <select
                  aria-label={`Triage alert ${alert.id}`}
                  value={alert.status}
                  onChange={(e) =>
                    triageMutation.mutate({
                      alertId: alert.id,
                      status: e.target.value as RiskAlertStatus,
                    })
                  }
                  className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white"
                >
                  {RISK_ALERT_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              )}
            </div>
          ))}
          {alertsQuery.data?.data.length === 0 && (
            <p className="text-xs text-slate-400">No risk alerts logged yet.</p>
          )}
        </div>
      </section>
    </div>
  );
}
