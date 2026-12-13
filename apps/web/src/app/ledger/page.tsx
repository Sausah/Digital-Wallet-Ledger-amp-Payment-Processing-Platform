import { AppShell } from "@/components/AppShell";
import { LedgerPanel } from "@/components/LedgerPanel";

export default function LedgerPage() {
  return (
    <AppShell>
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-white">Double-Entry Ledger</h1>
        <LedgerPanel />
      </div>
    </AppShell>
  );
}
