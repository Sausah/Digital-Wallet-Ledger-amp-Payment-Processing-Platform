"use client";

import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CURRENCIES,
  CreatePaymentIntentSchema,
  CurrencyCode,
  PaginationMeta,
  PaymentIntentDTO,
  WalletDTO,
} from "@fincore/shared-types";
import { useAuth } from "@/lib/auth-context";

export function PaymentIntentsPanel() {
  const { user, accessToken, authenticatedFetch } = useAuth();
  const queryClient = useQueryClient();

  const [merchantWalletId, setMerchantWalletId] = useState("");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState<CurrencyCode>("USD");
  const [captureMethod, setCaptureMethod] = useState<"AUTOMATIC" | "MANUAL">("MANUAL");
  const [description, setDescription] = useState("");
  const [customerWalletId, setCustomerWalletId] = useState("");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const walletsQuery = useQuery({
    queryKey: ["wallets"],
    queryFn: () =>
      authenticatedFetch<{ data: WalletDTO[]; pagination: PaginationMeta }>("/wallets"),
    enabled: Boolean(accessToken),
  });

  const intentsQuery = useQuery({
    queryKey: ["payment-intents"],
    queryFn: () =>
      authenticatedFetch<{ data: PaymentIntentDTO[]; pagination: PaginationMeta }>("/payment-intents"),
    enabled: Boolean(accessToken),
  });

  const createIntentMutation = useMutation({
    mutationFn: async () => {
      const parsed = CreatePaymentIntentSchema.safeParse({
        merchantWalletId: merchantWalletId || walletsQuery.data?.data[0]?.id,
        amount,
        currency,
        captureMethod,
        description: description.trim() || "Simulated checkout",
      });
      if (!parsed.success) {
        throw new Error(parsed.error.issues[0]?.message ?? "Invalid payment intent");
      }
      const key =
        typeof crypto !== "undefined" && crypto.randomUUID
          ? `pi-${crypto.randomUUID()}`
          : `pi-${Date.now()}`;
      return authenticatedFetch<{ paymentIntent: PaymentIntentDTO }>("/payment-intents", {
        method: "POST",
        idempotencyKey: key,
        body: parsed.data,
      });
    },
    onSuccess: async (res) => {
      setErrorMsg(null);
      setAmount("");
      setStatusMsg(`PaymentIntent ${res.paymentIntent.id.slice(0, 8)} created (${res.paymentIntent.status}).`);
      await queryClient.invalidateQueries({ queryKey: ["payment-intents"] });
    },
    onError: (err) => {
      setStatusMsg(null);
      setErrorMsg(err instanceof Error ? err.message : "Failed to create payment intent");
    },
  });

  const transitionMutation = useMutation({
    mutationFn: async ({
      intentId,
      action,
    }: {
      intentId: string;
      action: "authorize" | "capture" | "cancel";
    }) => {
      if (action === "authorize") {
        return authenticatedFetch<{ paymentIntent: PaymentIntentDTO }>(
          `/payment-intents/${intentId}/authorize`,
          {
            method: "POST",
            body: { customerWalletId: customerWalletId || walletsQuery.data?.data[0]?.id },
          }
        );
      }
      return authenticatedFetch<{ paymentIntent: PaymentIntentDTO }>(
        `/payment-intents/${intentId}/${action}`,
        { method: "POST" }
      );
    },
    onSuccess: async (res) => {
      setErrorMsg(null);
      setStatusMsg(`PaymentIntent transitioned to ${res.paymentIntent.status}.`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["payment-intents"] }),
        queryClient.invalidateQueries({ queryKey: ["wallets"] }),
      ]);
    },
    onError: (err) => {
      setStatusMsg(null);
      setErrorMsg(err instanceof Error ? err.message : "Transition failed");
    },
  });

  if (!user) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-300">
        Please sign in to manage payment intents and refunds.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
        <h2 className="text-lg font-semibold text-white">Create Simulated Payment Intent</h2>
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            createIntentMutation.mutate();
          }}
          className="grid grid-cols-1 sm:grid-cols-2 gap-4"
        >
          <div>
            <label htmlFor="pi-merchant" className="block text-xs font-medium text-slate-300 mb-1">
              Merchant Wallet
            </label>
            <select
              id="pi-merchant"
              value={merchantWalletId || walletsQuery.data?.data[0]?.id || ""}
              onChange={(e) => setMerchantWalletId(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            >
              {walletsQuery.data?.data.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.accountNumber} ({w.currency})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="pi-amount" className="block text-xs font-medium text-slate-300 mb-1">
                Amount
              </label>
              <input
                id="pi-amount"
                type="text"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="99.00"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white"
              />
            </div>
            <div>
              <label htmlFor="pi-currency" className="block text-xs font-medium text-slate-300 mb-1">
                Currency
              </label>
              <select
                id="pi-currency"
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
          <div>
            <label htmlFor="pi-capture" className="block text-xs font-medium text-slate-300 mb-1">
              Capture Method
            </label>
            <select
              id="pi-capture"
              value={captureMethod}
              onChange={(e) => setCaptureMethod(e.target.value as "AUTOMATIC" | "MANUAL")}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            >
              <option value="MANUAL">MANUAL (Escrow Hold -&gt; Capture)</option>
              <option value="AUTOMATIC">AUTOMATIC</option>
            </select>
          </div>
          <div>
            <label htmlFor="pi-desc" className="block text-xs font-medium text-slate-300 mb-1">
              Description
            </label>
            <input
              id="pi-desc"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Order #1042"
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
              disabled={createIntentMutation.isPending}
              className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              Create Intent
            </button>
          </div>
        </form>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-white">Payment Intents Lifecycle</h2>
          <input
            type="text"
            value={customerWalletId}
            onChange={(e) => setCustomerWalletId(e.target.value)}
            placeholder="Payer wallet UUID for authorize"
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-mono text-white w-72"
          />
        </div>
        <div className="space-y-2">
          {intentsQuery.data?.data.map((pi) => (
            <div
              key={pi.id}
              className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
            >
              <div>
                <div className="font-mono text-white">
                  {pi.amount} {pi.currency} •{" "}
                  <span className="text-sky-300">{pi.status}</span> ({pi.captureMethod})
                </div>
                <div className="text-slate-400">{pi.description}</div>
              </div>
              <div className="flex gap-2">
                {pi.status === "CREATED" && (
                  <button
                    type="button"
                    onClick={() => transitionMutation.mutate({ intentId: pi.id, action: "authorize" })}
                    className="rounded bg-sky-600 hover:bg-sky-500 px-2.5 py-1 text-white"
                  >
                    Authorize
                  </button>
                )}
                {pi.status === "AUTHORIZED" && (
                  <button
                    type="button"
                    onClick={() => transitionMutation.mutate({ intentId: pi.id, action: "capture" })}
                    className="rounded bg-emerald-600 hover:bg-emerald-500 px-2.5 py-1 text-white"
                  >
                    Capture
                  </button>
                )}
                {(pi.status === "CREATED" || pi.status === "AUTHORIZED") && (
                  <button
                    type="button"
                    onClick={() => transitionMutation.mutate({ intentId: pi.id, action: "cancel" })}
                    className="rounded border border-slate-700 px-2.5 py-1 text-slate-300"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
