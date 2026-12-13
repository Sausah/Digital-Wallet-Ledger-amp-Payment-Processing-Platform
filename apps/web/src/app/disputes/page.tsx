import { AppShell } from "@/components/AppShell";
import { DisputesPanel } from "@/components/DisputesReconPanel";

export default function DisputesPage() {
  return (
    <AppShell>
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-white">Disputes Resolution</h1>
        <DisputesPanel />
      </div>
    </AppShell>
  );
}
