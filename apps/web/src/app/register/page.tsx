import Link from "next/link";
import { RegisterForm } from "@/components/AuthForms";

export default function RegisterPage() {
  return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/80 p-7 space-y-6">
        <div>
          <h1 className="text-xl font-bold text-white">Create FinCore Account</h1>
          <p className="mt-1 text-xs text-slate-400">
            Creates a synthetic CUSTOMER profile with server-side validation.
          </p>
        </div>
        <RegisterForm />
        <p className="text-center text-xs text-slate-400">
          Already registered?{" "}
          <Link href="/login" className="text-emerald-400 hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
