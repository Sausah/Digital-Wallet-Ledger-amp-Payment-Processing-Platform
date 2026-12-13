import Link from "next/link";
import { LoginForm } from "@/components/AuthForms";

export default function LoginPage() {
  return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/80 p-7 space-y-6">
        <div>
          <h1 className="text-xl font-bold text-white">Sign in to FinCore</h1>
          <p className="mt-1 text-xs text-slate-400">
            Simulated FinTech environment. Use synthetic credentials only.
          </p>
        </div>
        <LoginForm />
        <p className="text-center text-xs text-slate-400">
          Need an account?{" "}
          <Link href="/register" className="text-emerald-400 hover:underline">
            Register
          </Link>
        </p>
      </div>
    </div>
  );
}
