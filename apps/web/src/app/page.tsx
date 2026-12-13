"use client";

import React from "react";
import Link from "next/link";
import { ShieldCheck, UserCheck, Lock, Layers } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/lib/auth-context";

const PHASE_MODULES = [
  {
    title: "Authentication, RBAC & Profiles",
    phase: "Phase 2 (Active)",
    description:
      "JWT access + rotating refresh token families, simulated MFA, sensitive-action re-auth, 5-role RBAC, and KYC profile management.",
  },
  {
    title: "Wallets, Beneficiaries & Double-Entry Ledger",
    phase: "Phase 3 (Next)",
    description:
      "Multi-currency wallets (USD/EUR/GBP), immutable NUMERIC(19,4) ledger entries, and balanced debit/credit transactions.",
  },
  {
    title: "Transfers, Payment Intents & Reconciliation",
    phase: "Phase 4",
    description:
      "Idempotent P2P transfers, capture/refund state machines, disputes, and batch reconciliation.",
  },
  {
    title: "FastAPI Risk Analytics & Agentic Operations",
    phase: "Phase 5–6",
    description:
      "Decimal risk scoring, pgvector financial assistant with citations, and LangGraph human-approved workflows.",
  },
];

export default function HomePage() {
  const { user, isHydrated } = useAuth();

  return (
    <AppShell>
      <div className="space-y-6">
        <header className="rounded-2xl border border-slate-800 bg-gradient-to-br from-slate-900 via-slate-900 to-emerald-950/30 p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                <ShieldCheck className="h-3.5 w-3.5" />
                Synthetic Data Environment • No Real Money
              </span>
              <h1 className="mt-3 text-2xl font-bold tracking-tight text-white">
                {user ? `Welcome back, ${user.profile.fullName}` : "FinCore Operations & Wallet Portal"}
              </h1>
              <p className="mt-1 text-sm text-slate-300">
                {user
                  ? `Signed in as ${user.role} • KYC ${user.profile.kycTier} (${user.profile.kycStatus})`
                  : "Sign in or register a synthetic FinCore account to access your role-scoped dashboard."}
              </p>
            </div>
            {isHydrated && !user && (
              <div className="flex gap-3">
                <Link
                  href="/login"
                  className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-sm font-semibold text-white"
                >
                  Sign in
                </Link>
                <Link
                  href="/register"
                  className="rounded-lg border border-slate-700 hover:bg-slate-800 px-4 py-2 text-sm font-semibold text-slate-200"
                >
                  Register
                </Link>
              </div>
            )}
          </div>
        </header>

        <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
            <UserCheck className="h-5 w-5 text-emerald-400" />
            <h2 className="mt-3 text-sm font-semibold text-white">Identity & Role</h2>
            <p className="mt-1 text-xs text-slate-400">
              {user ? `${user.email} (${user.role})` : "Unauthenticated guest session"}
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
            <Lock className="h-5 w-5 text-sky-400" />
            <h2 className="mt-3 text-sm font-semibold text-white">MFA & Re-Auth</h2>
            <p className="mt-1 text-xs text-slate-400">
              {user
                ? user.mfaEnabled
                  ? "Simulated TOTP active for login and sensitive actions"
                  : "MFA currently disabled — enable in Profile & Security"
                : "Supports simulated TOTP and X-Reauth-Token protection"}
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
            <Layers className="h-5 w-5 text-violet-400" />
            <h2 className="mt-3 text-sm font-semibold text-white">Ledger Engine</h2>
            <p className="mt-1 text-xs text-slate-400">
              NUMERIC(19,4) double-entry schema migrated; wallet APIs launch in Phase 3.
            </p>
          </div>
        </section>

        <section id="roadmap" className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
          <h2 className="text-base font-semibold text-white mb-4">Platform Module Architecture</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {PHASE_MODULES.map((mod) => (
              <div
                key={mod.title}
                className="rounded-lg border border-slate-800 bg-slate-950/60 p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-medium text-white">{mod.title}</h3>
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                    {mod.phase}
                  </span>
                </div>
                <p className="mt-2 text-xs text-slate-400 leading-relaxed">{mod.description}</p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </AppShell>
  );
}
