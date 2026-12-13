"use client";

import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BeneficiaryDTO,
  CURRENCIES,
  CreateBeneficiarySchema,
  CurrencyCode,
  PaginationMeta,
} from "@fincore/shared-types";
import { FinCoreApiError } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";

export function BeneficiariesPanel() {
  const { user, accessToken, authenticatedFetch } = useAuth();
  const queryClient = useQueryClient();

  const [nickname, setNickname] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const [accountIdentifier, setAccountIdentifier] = useState("");
  const [routingCodeSim, setRoutingCodeSim] = useState("");
  const [currency, setCurrency] = useState<CurrencyCode>("USD");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const beneficiariesQuery = useQuery({
    queryKey: ["beneficiaries"],
    queryFn: () =>
      authenticatedFetch<{ data: BeneficiaryDTO[]; pagination: PaginationMeta }>("/beneficiaries"),
    enabled: Boolean(accessToken),
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      const parsed = CreateBeneficiarySchema.safeParse({
        nickname,
        recipientName,
        accountIdentifier,
        routingCodeSim: routingCodeSim.trim() || undefined,
        currency,
      });
      if (!parsed.success) {
        throw new Error(parsed.error.issues[0]?.message ?? "Invalid beneficiary details");
      }
      return authenticatedFetch<{ beneficiary: BeneficiaryDTO }>("/beneficiaries", {
        method: "POST",
        body: parsed.data,
      });
    },
    onSuccess: async () => {
      setErrorMsg(null);
      setNickname("");
      setRecipientName("");
      setAccountIdentifier("");
      setRoutingCodeSim("");
      await queryClient.invalidateQueries({ queryKey: ["beneficiaries"] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save beneficiary");
    },
  });

  const removeMutation = useMutation({
    mutationFn: (id: string) =>
      authenticatedFetch<void>(`/beneficiaries/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["beneficiaries"] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof FinCoreApiError ? err.message : "Failed to remove beneficiary");
    },
  });

  if (!user) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-300">
        Please sign in to manage beneficiaries.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
        <h2 className="text-lg font-semibold text-white">Add Synthetic Beneficiary</h2>
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
          className="grid grid-cols-1 sm:grid-cols-2 gap-4"
        >
          <div>
            <label htmlFor="ben-nickname" className="block text-xs font-medium text-slate-300 mb-1">
              Nickname
            </label>
            <input
              id="ben-nickname"
              type="text"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              placeholder="Primary Checking Sim"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="ben-recipient" className="block text-xs font-medium text-slate-300 mb-1">
              Recipient Name
            </label>
            <input
              id="ben-recipient"
              type="text"
              value={recipientName}
              onChange={(e) => setRecipientName(e.target.value)}
              placeholder="Alex Rivera"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="ben-account" className="block text-xs font-medium text-slate-300 mb-1">
              Synthetic Account / IBAN
            </label>
            <input
              id="ben-account"
              type="text"
              value={accountIdentifier}
              onChange={(e) => setAccountIdentifier(e.target.value)}
              placeholder="SIM-ACCT-001928"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="ben-routing" className="block text-xs font-medium text-slate-300 mb-1">
                Routing Code (Sim)
              </label>
              <input
                id="ben-routing"
                type="text"
                value={routingCodeSim}
                onChange={(e) => setRoutingCodeSim(e.target.value)}
                placeholder="021000021"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label htmlFor="ben-currency" className="block text-xs font-medium text-slate-300 mb-1">
                Currency
              </label>
              <select
                id="ben-currency"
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
          </div>
          {errorMsg && (
            <p role="alert" className="sm:col-span-2 text-xs text-rose-400">
              {errorMsg}
            </p>
          )}
          <div className="sm:col-span-2 flex justify-end">
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              {createMutation.isPending ? "Saving..." : "Save Beneficiary"}
            </button>
          </div>
        </form>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-3">
        <h2 className="text-lg font-semibold text-white">Saved Beneficiaries</h2>
        <div className="space-y-2">
          {beneficiariesQuery.data?.data.map((b) => (
            <div
              key={b.id}
              className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
            >
              <div>
                <div className="font-semibold text-white">
                  {b.nickname} <span className="text-sky-300 font-mono">({b.currency})</span>
                </div>
                <div className="text-slate-400">
                  {b.recipientName} • {b.accountIdentifier}
                  {b.routingCodeSim ? ` • Routing ${b.routingCodeSim}` : ""}
                </div>
              </div>
              <button
                type="button"
                onClick={() => removeMutation.mutate(b.id)}
                className="rounded border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 px-2.5 py-1 text-rose-300"
              >
                Remove
              </button>
            </div>
          ))}
          {beneficiariesQuery.data?.data.length === 0 && (
            <p className="text-xs text-slate-400">No saved beneficiaries yet.</p>
          )}
        </div>
      </section>
    </div>
  );
}
