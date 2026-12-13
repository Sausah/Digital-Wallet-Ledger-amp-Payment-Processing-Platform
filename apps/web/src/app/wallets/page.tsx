import { AppShell } from "@/components/AppShell";
import { WalletsPanel } from "@/components/WalletsPanel";

export default function WalletsPage() {
  return (
    <AppShell>
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-white">Wallets & Simulated Banking</h1>
        <WalletsPanel />
      </div>
    </AppShell>
  );
}
