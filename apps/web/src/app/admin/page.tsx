import { AppShell } from "@/components/AppShell";
import { AdminDirectoryPanel } from "@/components/AdminDirectoryPanel";

export default function AdminPage() {
  return (
    <AppShell>
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-white">Staff Directory, RBAC & Audit Logs</h1>
        <AdminDirectoryPanel />
      </div>
    </AppShell>
  );
}
