import { AppShell } from "@/components/AppShell";
import { AiOpsPanel } from "@/components/AiOpsPanel";

export default function AiPage() {
  return (
    <AppShell>
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-white">AI Financial Assistant & Agent Operations</h1>
        <AiOpsPanel />
      </div>
    </AppShell>
  );
}
