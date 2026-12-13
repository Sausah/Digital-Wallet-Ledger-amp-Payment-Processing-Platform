"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  Bot,
  FileText,
  Landmark,
  LogOut,
  ShieldCheck,
  UserCheck,
  Users,
  Wallet,
} from "lucide-react";
import { UserRole } from "@fincore/shared-types";
import { useAuth } from "@/lib/auth-context";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles?: UserRole[];
  badge?: string;
}

const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Overview", icon: Activity },
  { href: "/wallets", label: "Wallets & Banking", icon: Wallet },
  { href: "/transfers", label: "Transfers & Statements", icon: Landmark },
  { href: "/payments", label: "Payment Intents & Refunds", icon: Landmark },
  { href: "/beneficiaries", label: "Beneficiaries", icon: UserCheck },
  { href: "/ledger", label: "Double-Entry Ledger", icon: FileText },
  { href: "/disputes", label: "Disputes", icon: ShieldCheck },
  {
    href: "/reconciliation",
    label: "Reconciliation",
    icon: FileText,
    roles: ["OPERATIONS_ANALYST", "FINANCE_ADMIN", "PLATFORM_ADMIN"],
  },
  {
    href: "/risk",
    label: "Risk & Analytics",
    icon: Activity,
    roles: ["SUPPORT_AGENT", "OPERATIONS_ANALYST", "FINANCE_ADMIN", "PLATFORM_ADMIN"],
  },
  {
    href: "/ai",
    label: "AI Assistant & Agents",
    icon: Bot,
  },
  {
    href: "/notifications",
    label: "Notifications & Webhooks",
    icon: Activity,
  },
  { href: "/profile", label: "Profile & Security", icon: ShieldCheck },
  {
    href: "/admin",
    label: "Directory & Audit",
    icon: Users,
    roles: ["SUPPORT_AGENT", "OPERATIONS_ANALYST", "FINANCE_ADMIN", "PLATFORM_ADMIN"],
  },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const pathname = usePathname();
  const [loggingOut, setLoggingOut] = useState(false);

  const visibleNav = NAV_ITEMS.filter((item) => {
    if (!item.roles) return true;
    return user ? item.roles.includes(user.role) : false;
  });

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await logout();
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col md:flex-row">
      <aside className="w-full md:w-72 border-b md:border-b-0 md:border-r border-slate-800 bg-slate-900/70 p-5 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-3 pb-6 border-b border-slate-800">
            <div className="h-10 w-10 rounded-xl bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center">
              <ShieldCheck className="h-5 w-5 text-emerald-400" />
            </div>
            <div>
              <h1 className="font-semibold tracking-tight text-white">FinCore</h1>
              <p className="text-xs text-slate-400">Simulated FinTech Platform</p>
            </div>
          </div>

          <nav className="mt-6 space-y-1.5" aria-label="Primary Navigation">
            {visibleNav.map((item) => {
              const Icon = item.icon;
              const isActive = pathname === item.href;
              return (
                <Link
                  key={`${item.href}-${item.label}`}
                  href={item.href}
                  className={`flex items-center justify-between rounded-lg px-3 py-2 text-sm transition ${
                    isActive
                      ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                      : "text-slate-300 hover:bg-slate-800/80 hover:text-white"
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </span>
                  {item.badge && (
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
                      {item.badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
        </div>

        {user ? (
          <div className="mt-8 pt-4 border-t border-slate-800 space-y-3">
            <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-3">
              <p className="text-xs font-medium text-white truncate">{user.profile.fullName}</p>
              <p className="text-[11px] text-slate-400 truncate">{user.email}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <span className="inline-flex items-center rounded-md bg-sky-500/15 px-2 py-0.5 text-[10px] font-medium text-sky-300 border border-sky-500/30">
                  {user.role}
                </span>
                <span
                  className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-medium border ${
                    user.mfaEnabled
                      ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                      : "bg-amber-500/15 text-amber-300 border-amber-500/30"
                  }`}
                >
                  {user.mfaEnabled ? "MFA Active" : "MFA Off"}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              disabled={loggingOut}
              className="w-full flex items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-800/60 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
            >
              <LogOut className="h-3.5 w-3.5" />
              {loggingOut ? "Signing out..." : "Sign out"}
            </button>
          </div>
        ) : (
          <div className="mt-8 pt-4 border-t border-slate-800 flex gap-2">
            <Link
              href="/login"
              className="flex-1 text-center rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-2 text-xs font-semibold text-white"
            >
              Sign in
            </Link>
            <Link
              href="/register"
              className="flex-1 text-center rounded-lg border border-slate-700 hover:bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200"
            >
              Register
            </Link>
          </div>
        )}
      </aside>

      <main className="flex-1 p-6 md:p-8 overflow-y-auto">
        <div className="mx-auto max-w-5xl">{children}</div>
      </main>
    </div>
  );
}
