"use client";

import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BeneficiaryDTO,
  CURRENCIES,
  CreateWalletSchema,
  CurrencyCode,
  LedgerEntryDTO,
  PaginationMeta,
  SimulatedDepositSchema,
  SimulatedWithdrawalSchema,
  WalletDTO,
} from "@fincore/shared-types";
import { FinCoreApiError } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";

function newIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${prefix}-${rand}`;
}

export function WalletsPanel() {
  const { user, accessToken, authenticatedFetch } = useAuth();
  const queryClient = useQueryClient();

  const [newCurrency, setNewCurrency] = useState<CurrencyCode>("USD");
  const [selectedWalletId, setSelectedWalletId] = useState<string>("");
  const [opMode, setOpMode] = useState<"DEPOSIT" | "WITHDRAW">("DEPOSIT");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [beneficiaryId, setBeneficiaryId] = useState("");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const walletsQuery = useQuery({
    queryKey: ["wallets"],
    queryFn: () =>
      authenticatedFetch<{ data: WalletDTO[]; pagination: PaginationMeta }>("/wallets"),
    enabled: Boolean(accessToken),
  });

  const beneficiariesQuery = useQuery({
    queryKey: ["beneficiaries"],
    queryFn: () =>
      authenticatedFetch<{ data: BeneficiaryDTO[]; pagination: PaginationMeta }>("/beneficiaries"),
    enabled: Boolean(accessToken),
  });

  const activeWalletId = selectedWalletId || walletsQuery.data?.data[0]?.id || "";
  const activeWallet = walletsQuery.data?.data.find((w) => w.id === activeWalletId);

  const entriesQuery = useQuery({
    queryKey: ["wallet-entries", activeWalletId],
    queryFn: () =>
      authenticatedFetch<{ data: LedgerEntryDTO[]; pagination: PaginationMeta }>(
        `/wallets/${activeWalletId}/entries`
      ),
    enabled: Boolean(accessToken && activeWalletId),
  });

  const createWalletMutation = useMutation({
    mutationFn: async () => {
      const parsed = CreateWalletSchema.safeParse({ currency: newCurrency });
      if (!parsed.success) throw new Error("Select a supported currency");
      return authenticatedFetch<{ wallet: WalletDTO }>("/wallets", {
        method: "POST",
        body: parsed.data,
      });
    },
    onSuccess: async (res) => {
      setErrorMsg(null);
      setStatusMsg(`Opened ${res.wallet.currency} wallet (${res.wallet.accountNumber}).`);
      setSelectedWalletId(res.wallet.id);
      await queryClient.invalidateQueries({ queryKey: ["wallets"] });
    },
    onError: (err) => {
      setStatusMsg(null);
      setErrorMsg(err instanceof FinCoreApiError ? err.message : "Failed to create wallet");
    },
  });

  const cashFlowMutation = useMutation({
    mutationFn: async () => {
      if (!activeWalletId) throw new Error("Select a wallet first");
      const idempotencyKey = newIdempotencyKey(opMode.toLowerCase());

      if (opMode === "DEPOSIT") {
        const parsed = SimulatedDepositSchema.safeParse({
          amount,
          description: description.trim() || "Simulated ACH Deposit",
        });
        if (!parsed.success) {
          throw new Error(parsed.error.issues[0]?.message ?? "Invalid deposit amount");
        }
        return authenticatedFetch<{ wallet: WalletDTO }>(`/wallets/${activeWalletId}/deposit`, {
          method: "POST",
          idempotencyKey,
          body: parsed.data,
        });
      }

      const parsed = SimulatedWithdrawalSchema.safeParse({
        amount,
        beneficiaryId: beneficiaryId || undefined,
        description: description.trim() || "Simulated Payout Withdrawal",
      });
      if (!parsed.success) {
        throw new Error(parsed.error.issues[0]?.message ?? "Invalid withdrawal amount");
      }
      return authenticatedFetch<{ wallet: WalletDTO }>(`/wallets/${activeWalletId}/withdraw`, {
        method: "POST",
        idempotencyKey,
        body: parsed.data,
      });
    },
    onSuccess: async (res) => {
      setErrorMsg(null);
      setAmount("");
      setDescription("");
      setStatusMsg(
        `${opMode === "DEPOSIT" ? "Simulated deposit" : "Simulated withdrawal"} posted. Balance: ${res.wallet.balance} ${res.wallet.currency}`
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["wallets"] }),
        queryClient.invalidateQueries({ queryKey: ["wallet-entries", activeWalletId] }),
        queryClient.invalidateQueries({ queryKey: ["ledger-transactions"] }),
      ]);
    },
    onError: (err) => {
      setStatusMsg(null);
      setErrorMsg(err instanceof Error ? err.message : "Operation failed");
    },
  });

  if (!user) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-300">
        Please sign in to access wallets and simulated banking operations.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-white">Multi-Currency Wallets</h2>
            <p className="text-xs text-slate-400">
              Balances are persisted via double-entry NUMERIC(19,4) ledger postings on the backend.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              aria-label="New wallet currency"
              value={newCurrency}
              onChange={(e) => setNewCurrency(e.target.value as CurrencyCode)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
            >
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => createWalletMutation.mutate()}
              disabled={createWalletMutation.isPending}
              className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
            >
              {createWalletMutation.isPending ? "Opening..." : "Open Wallet"}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {walletsQuery.data?.data.map((w) => {
            const isSelected = w.id === activeWalletId;
            return (
              <button
                key={w.id}
                type="button"
                onClick={() => setSelectedWalletId(w.id)}
                className={`text-left rounded-xl border p-4 transition ${
                  isSelected
                    ? "border-emerald-500/60 bg-emerald-500/10"
                    : "border-slate-800 bg-slate-950/60 hover:border-slate-700"
                }`}
              >
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span className="font-mono">{w.accountNumber}</span>
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-sky-300">
                    {w.status}
                  </span>
                </div>
                <div className="mt-3 text-2xl font-bold font-mono text-white">
                  {w.balance}{" "}
                  <span className="text-sm font-normal text-slate-400">{w.currency}</span>
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  {w.walletType} • v{w.version}
                </div>
              </button>
            );
          })}
          {walletsQuery.data?.data.length === 0 && (
            <p className="text-xs text-slate-400 md:col-span-3">
              No wallets yet. Open a USD, EUR, or GBP wallet to start.
            </p>
          )}
        </div>
      </section>

      {activeWallet && (
        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold text-white">
                Simulated Deposit / Withdrawal ({activeWallet.accountNumber})
              </h2>
              <p className="text-xs text-slate-400">
                Uses Idempotency-Key headers and balanced SYSTEM_CLEARING postings.
              </p>
            </div>
            <div className="flex rounded-lg border border-slate-700 p-0.5 bg-slate-950">
              <button
                type="button"
                onClick={() => setOpMode("DEPOSIT")}
                className={`px-3 py-1 rounded-md text-xs font-medium ${
                  opMode === "DEPOSIT" ? "bg-emerald-600 text-white" : "text-slate-300"
                }`}
              >
                Deposit
              </button>
              <button
                type="button"
                onClick={() => setOpMode("WITHDRAW")}
                className={`px-3 py-1 rounded-md text-xs font-medium ${
                  opMode === "WITHDRAW" ? "bg-sky-600 text-white" : "text-slate-300"
                }`}
              >
                Withdraw
              </button>
            </div>
          </div>

          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              cashFlowMutation.mutate();
            }}
            className="grid grid-cols-1 sm:grid-cols-3 gap-4"
          >
            <div>
              <label htmlFor="cashflow-amount" className="block text-xs font-medium text-slate-300 mb-1">
                Amount ({activeWallet.currency})
              </label>
              <input
                id="cashflow-amount"
                type="text"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="250.00"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white"
              />
            </div>

            {opMode === "WITHDRAW" && (
              <div>
                <label htmlFor="cashflow-ben" className="block text-xs font-medium text-slate-300 mb-1">
                  Beneficiary (optional)
                </label>
                <select
                  id="cashflow-ben"
                  value={beneficiaryId}
                  onChange={(e) => setBeneficiaryId(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                >
                  <option value="">Direct Payout</option>
                  {beneficiariesQuery.data?.data
                    .filter((b) => b.currency === activeWallet.currency)
                    .map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.nickname} ({b.accountIdentifier})
                      </option>
                    ))}
                </select>
              </div>
            )}

            <div className={opMode === "DEPOSIT" ? "sm:col-span-2" : ""}>
              <label htmlFor="cashflow-desc" className="block text-xs font-medium text-slate-300 mb-1">
                Description
              </label>
              <input
                id="cashflow-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={
                  opMode === "DEPOSIT" ? "Simulated funding deposit" : "Simulated bank withdrawal"
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>

            <div className="sm:col-span-3 flex items-center justify-between gap-3">
              <div>
                {statusMsg && <p className="text-xs text-emerald-400">{statusMsg}</p>}
                {errorMsg && (
                  <p role="alert" className="text-xs text-rose-400">
                    {errorMsg}
                  </p>
                )}
              </div>
              <button
                type="submit"
                disabled={cashFlowMutation.isPending}
                className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                {cashFlowMutation.isPending
                  ? "Posting Ledger..."
                  : opMode === "DEPOSIT"
                    ? "Submit Simulated Deposit"
                    : "Submit Simulated Withdrawal"}
              </button>
            </div>
          </form>

          <div className="pt-4 border-t border-slate-800 space-y-2">
            <h3 className="text-sm font-semibold text-white">Wallet Ledger Entries</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="py-2 pr-4">Type</th>
                    <th className="py-2 pr-4">Amount</th>
                    <th className="py-2 pr-4">Balance After</th>
                    <th className="py-2">Posted</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 font-mono">
                  {entriesQuery.data?.data.map((entry) => (
                    <tr key={entry.id}>
                      <td
                        className={`py-2 pr-4 ${
                          entry.entryType === "CREDIT" ? "text-emerald-400" : "text-amber-300"
                        }`}
                      >
                        {entry.entryType}
                      </td>
                      <td className="py-2 pr-4">
                        {entry.amount} {entry.currency}
                      </td>
                      <td className="py-2 pr-4">{entry.balanceAfter}</td>
                      <td className="py-2 text-slate-400">
                        {new Date(entry.createdAt).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                  {entriesQuery.data?.data.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-3 text-slate-400 font-sans">
                        No ledger postings recorded for this wallet yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
