import { AppShell } from "@/components/AppShell";
import { ReconciliationPanel } from "@/components/DisputesReconPanel";

export default function ReconciliationPage() {
  return (
    <AppShell>
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-white">Payment Reconciliation</h1>
        <ReconciliationPanel />
      </div>
    </AppShell>
  );
}
