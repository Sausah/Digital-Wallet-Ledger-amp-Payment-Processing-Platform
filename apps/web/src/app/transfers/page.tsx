import { AppShell } from "@/components/AppShell";
import { TransfersPanel } from "@/components/TransfersPanel";

export default function TransfersPage() {
  return (
    <AppShell>
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-white">Transfers & Financial Statements</h1>
        <TransfersPanel />
      </div>
    </AppShell>
  );
}
