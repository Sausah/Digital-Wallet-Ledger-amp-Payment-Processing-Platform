import { AppShell } from "@/components/AppShell";
import { ProfileSecurityPanel } from "@/components/ProfileSecurityPanel";

export default function ProfilePage() {
  return (
    <AppShell>
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-white">Profile & Account Security</h1>
        <ProfileSecurityPanel />
      </div>
    </AppShell>
  );
}
