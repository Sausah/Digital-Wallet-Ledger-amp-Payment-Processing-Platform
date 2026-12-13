"use client";

import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CreateTransferSchema,
  FinancialStatementDTO,
  PaginationMeta,
  TransferDTO,
  WalletDTO,
} from "@fincore/shared-types";
import { useAuth } from "@/lib/auth-context";

export function TransfersPanel() {
  const { user, accessToken, authenticatedFetch } = useAuth();
  const queryClient = useQueryClient();

  const [senderWalletId, setSenderWalletId] = useState("");
  const [receiverWalletId, setReceiverWalletId] = useState("");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [statementWalletId, setStatementWalletId] = useState("");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const walletsQuery = useQuery({
    queryKey: ["wallets"],
    queryFn: () =>
      authenticatedFetch<{ data: WalletDTO[]; pagination: PaginationMeta }>("/wallets"),
    enabled: Boolean(accessToken),
  });

  const transfersQuery = useQuery({
    queryKey: ["transfers"],
    queryFn: () =>
      authenticatedFetch<{ data: TransferDTO[]; pagination: PaginationMeta }>("/transfers"),
    enabled: Boolean(accessToken),
  });

  const activeStmtWalletId = statementWalletId || walletsQuery.data?.data[0]?.id || "";
  const statementQuery = useQuery({
    queryKey: ["statement", activeStmtWalletId],
    queryFn: () =>
      authenticatedFetch<{ statement: FinancialStatementDTO }>(
        `/statements/wallets/${activeStmtWalletId}`
      ),
    enabled: Boolean(accessToken && activeStmtWalletId),
  });

  const transferMutation = useMutation({
    mutationFn: async () => {
      const parsed = CreateTransferSchema.safeParse({
        senderWalletId: senderWalletId || walletsQuery.data?.data[0]?.id,
        receiverWalletId: receiverWalletId.trim(),
        amount,
        description: description.trim() || "Wallet-to-wallet transfer",
      });
      if (!parsed.success) {
        throw new Error(parsed.error.issues[0]?.message ?? "Invalid transfer parameters");
      }
      const key =
        typeof crypto !== "undefined" && crypto.randomUUID
          ? `trf-${crypto.randomUUID()}`
          : `trf-${Date.now()}`;
      return authenticatedFetch<{ transfer: TransferDTO }>("/transfers", {
        method: "POST",
        idempotencyKey: key,
        body: parsed.data,
      });
    },
    onSuccess: async (res) => {
      setErrorMsg(null);
      setAmount("");
      setStatusMsg(
        `Transfer ${res.transfer.amount} ${res.transfer.currency} completed (${res.transfer.status}).`
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["wallets"] }),
        queryClient.invalidateQueries({ queryKey: ["transfers"] }),
        queryClient.invalidateQueries({ queryKey: ["statement", activeStmtWalletId] }),
      ]);
    },
    onError: (err) => {
      setStatusMsg(null);
      setErrorMsg(err instanceof Error ? err.message : "Transfer failed");
    },
  });

  if (!user) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-300">
        Please sign in to initiate transfers and view financial statements.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
        <h2 className="text-lg font-semibold text-white">Atomic Wallet-to-Wallet Transfer</h2>
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            transferMutation.mutate();
          }}
          className="grid grid-cols-1 sm:grid-cols-2 gap-4"
        >
          <div>
            <label htmlFor="trf-sender" className="block text-xs font-medium text-slate-300 mb-1">
              Sender Wallet
            </label>
            <select
              id="trf-sender"
              value={senderWalletId || walletsQuery.data?.data[0]?.id || ""}
              onChange={(e) => setSenderWalletId(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            >
              {walletsQuery.data?.data.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.accountNumber} ({w.balance} {w.currency})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="trf-receiver" className="block text-xs font-medium text-slate-300 mb-1">
              Receiver Wallet UUID
            </label>
            <input
              id="trf-receiver"
              type="text"
              value={receiverWalletId}
              onChange={(e) => setReceiverWalletId(e.target.value)}
              placeholder="Target wallet UUID"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white"
            />
          </div>
          <div>
            <label htmlFor="trf-amount" className="block text-xs font-medium text-slate-300 mb-1">
              Amount
            </label>
            <input
              id="trf-amount"
              type="text"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="50.00"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white"
            />
          </div>
          <div>
            <label htmlFor="trf-desc" className="block text-xs font-medium text-slate-300 mb-1">
              Description
            </label>
            <input
              id="trf-desc"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Invoice payment"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div className="sm:col-span-2 flex items-center justify-between gap-3">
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
              disabled={transferMutation.isPending}
              className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              {transferMutation.isPending ? "Executing..." : "Send Transfer"}
            </button>
          </div>
        </form>
      </section>

      {statementQuery.data?.statement && (
        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-white">
              Financial Statement ({statementQuery.data.statement.accountNumber})
            </h2>
            <select
              aria-label="Statement wallet"
              value={activeStmtWalletId}
              onChange={(e) => setStatementWalletId(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
            >
              {walletsQuery.data?.data.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.accountNumber} ({w.currency})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
            <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
              <div className="text-slate-400">Opening</div>
              <div className="mt-1 text-white">{statementQuery.data.statement.openingBalance}</div>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
              <div className="text-slate-400">Credits</div>
              <div className="mt-1 text-emerald-400">{statementQuery.data.statement.totalCredits}</div>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
              <div className="text-slate-400">Debits</div>
              <div className="mt-1 text-amber-300">{statementQuery.data.statement.totalDebits}</div>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
              <div className="text-slate-400">Closing</div>
              <div className="mt-1 text-sky-300">{statementQuery.data.statement.closingBalance}</div>
            </div>
          </div>
        </section>
      )}

      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-3">
        <h2 className="text-lg font-semibold text-white">Recent Transfers</h2>
        <div className="space-y-2">
          {transfersQuery.data?.data.map((trf) => (
            <div
              key={trf.id}
              className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 flex flex-wrap items-center justify-between gap-2 text-xs font-mono"
            >
              <div>
                <span className="text-emerald-300">{trf.amount} {trf.currency}</span>{" "}
                <span className="text-slate-400">
                  {trf.senderWalletId.slice(0, 8)} -&gt; {trf.receiverWalletId.slice(0, 8)}
                </span>
              </div>
              <div className="text-slate-400">{trf.status}</div>
            </div>
          ))}
          {transfersQuery.data?.data.length === 0 && (
            <p className="text-xs text-slate-400">No transfers recorded yet.</p>
          )}
        </div>
      </section>
    </div>
  );
}
