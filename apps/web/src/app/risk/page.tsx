import { AppShell } from "@/components/AppShell";
import { RiskAnalyticsPanel } from "@/components/RiskAnalyticsPanel";

export default function RiskPage() {
  return (
    <AppShell>
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-white">Risk Alerts & Decimal Analytics</h1>
        <RiskAnalyticsPanel />
      </div>
    </AppShell>
  );
}
