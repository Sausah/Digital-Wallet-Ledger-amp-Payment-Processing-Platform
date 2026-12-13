import { AppShell } from "@/components/AppShell";
import { NotificationsSandboxPanel } from "@/components/NotificationsSandboxPanel";

export default function NotificationsPage() {
  return (
    <AppShell>
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-white">Notifications & Payment Sandbox</h1>
        <NotificationsSandboxPanel />
      </div>
    </AppShell>
  );
}
