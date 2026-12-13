import { AppShell } from "@/components/AppShell";
import { PaymentIntentsPanel } from "@/components/PaymentIntentsPanel";

export default function PaymentsPage() {
  return (
    <AppShell>
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-white">Payment Intents & Refunds</h1>
        <PaymentIntentsPanel />
      </div>
    </AppShell>
  );
}
