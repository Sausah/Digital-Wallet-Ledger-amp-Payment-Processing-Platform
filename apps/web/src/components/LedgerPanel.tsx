"use client";

import React from "react";
import { useQuery } from "@tanstack/react-query";
import {
  LedgerTransactionDTO,
  PaginationMeta,
  TrialBalanceRowDTO,
} from "@fincore/shared-types";
import { useAuth } from "@/lib/auth-context";

export function LedgerPanel() {
  const { user, accessToken, authenticatedFetch } = useAuth();

  const canViewTrialBalance =
    user && ["OPERATIONS_ANALYST", "FINANCE_ADMIN", "PLATFORM_ADMIN"].includes(user.role);

  const txQuery = useQuery({
    queryKey: ["ledger-transactions"],
    queryFn: () =>
      authenticatedFetch<{ data: LedgerTransactionDTO[]; pagination: PaginationMeta }>(
        "/ledger/transactions?limit=25"
      ),
    enabled: Boolean(accessToken),
  });

  const trialQuery = useQuery({
    queryKey: ["ledger-trial-balance"],
    queryFn: () =>
      authenticatedFetch<{ data: TrialBalanceRowDTO[]; allBalanced: boolean }>(
        "/ledger/trial-balance"
      ),
    enabled: Boolean(accessToken && canViewTrialBalance),
  });

  if (!user) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-300">
        Please sign in to inspect double-entry ledger transactions.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {canViewTrialBalance && (
        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-white">Global Trial Balance</h2>
            <span
              className={`rounded-md px-2.5 py-1 text-xs font-medium border ${
                trialQuery.data?.allBalanced !== false
                  ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-300"
                  : "border-rose-500/30 bg-rose-500/15 text-rose-300"
              }`}
            >
              {trialQuery.data?.allBalanced !== false ? "All Currencies Balanced" : "Imbalance Detected"}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {trialQuery.data?.data.map((row) => (
              <div
                key={row.currency}
                className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs font-mono"
              >
                <div className="text-sky-300 font-semibold">{row.currency}</div>
                <div className="mt-1 text-slate-300">Debits: {row.totalDebits}</div>
                <div className="text-slate-300">Credits: {row.totalCredits}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-white">Double-Entry Ledger Transactions</h2>
          <p className="text-xs text-slate-400">
            Immutable balanced postings enforced at both application and PostgreSQL trigger layers.
          </p>
        </div>

        <div className="space-y-3">
          {txQuery.data?.data.map((tx) => (
            <div
              key={tx.id}
              className="rounded-lg border border-slate-800 bg-slate-950/70 p-4 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="font-mono text-white">
                  <span className="text-emerald-300">{tx.txType}</span> • {tx.referenceCode}
                </div>
                <div className="text-slate-400">
                  {tx.status} • {new Date(tx.createdAt).toLocaleString()}
                </div>
              </div>
              <p className="text-xs text-slate-300">{tx.description}</p>
              {tx.entries && tx.entries.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  {tx.entries.map((entry) => (
                    <div
                      key={entry.id}
                      className="rounded border border-slate-800 bg-slate-900/70 px-2.5 py-1.5 text-[11px] font-mono flex items-center justify-between"
                    >
                      <span
                        className={
                          entry.entryType === "CREDIT" ? "text-emerald-400" : "text-amber-300"
                        }
                      >
                        {entry.entryType} {entry.amount} {entry.currency}
                      </span>
                      <span className="text-slate-400">
                        bal={entry.balanceAfter} • wallet={entry.walletId.slice(0, 8)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
          {txQuery.data?.data.length === 0 && (
            <p className="text-xs text-slate-400">No ledger transactions recorded yet.</p>
          )}
        </div>
      </section>
    </div>
  );
}
