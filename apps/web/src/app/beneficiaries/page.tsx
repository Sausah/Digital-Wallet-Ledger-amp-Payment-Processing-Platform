import { AppShell } from "@/components/AppShell";
import { BeneficiariesPanel } from "@/components/BeneficiariesPanel";

export default function BeneficiariesPage() {
  return (
    <AppShell>
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-white">Beneficiary Management</h1>
        <BeneficiariesPanel />
      </div>
    </AppShell>
  );
}
