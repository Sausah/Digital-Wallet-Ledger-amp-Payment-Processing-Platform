"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import {
  AuthSessionResponse,
  LoginSchema,
  MfaVerifySchema,
  RegisterSchema,
} from "@fincore/shared-types";
import { apiRequest, FinCoreApiError } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";

export function LoginForm() {
  const router = useRouter();
  const { setSessionFromAuth } = useAuth();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mfaChallengeToken, setMfaChallengeToken] = useState<string | null>(null);
  const [mfaHint, setMfaHint] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsed = LoginSchema.safeParse({ email, password });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Invalid email or password");
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest<AuthSessionResponse>("/auth/login", {
        method: "POST",
        body: parsed.data,
      });

      if (res.mfaRequired && res.challengeToken) {
        setMfaChallengeToken(res.challengeToken);
        setMfaHint(res.simulatedMfaCodeHint ?? null);
        return;
      }

      setSessionFromAuth(res);
      router.push("/");
    } catch (err) {
      setError(err instanceof FinCoreApiError ? err.message : "Unable to sign in");
    } finally {
      setSubmitting(false);
    }
  };

  const handleMfaVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!mfaChallengeToken) return;

    const parsed = MfaVerifySchema.safeParse({
      challengeToken: mfaChallengeToken,
      code: mfaCode,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Enter a valid 6-digit MFA code");
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest<AuthSessionResponse>("/auth/mfa/verify", {
        method: "POST",
        body: parsed.data,
      });
      setSessionFromAuth(res);
      router.push("/");
    } catch (err) {
      setError(err instanceof FinCoreApiError ? err.message : "MFA verification failed");
    } finally {
      setSubmitting(false);
    }
  };

  if (mfaChallengeToken) {
    return (
      <form noValidate onSubmit={handleMfaVerify} className="space-y-4">
        <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 p-3 text-xs text-sky-200">
          Multi-factor verification is enabled for this account.
          {mfaHint && (
            <p className="mt-1 font-mono text-emerald-300">
              Simulated TOTP code: <strong>{mfaHint}</strong>
            </p>
          )}
        </div>
        <div>
          <label htmlFor="mfa-code" className="block text-xs font-medium text-slate-300 mb-1">
            6-digit MFA code
          </label>
          <input
            id="mfa-code"
            type="text"
            inputMode="numeric"
            maxLength={6}
            value={mfaCode}
            onChange={(e) => setMfaCode(e.target.value)}
            placeholder="000000"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
          />
        </div>
        {error && (
          <p role="alert" className="text-xs text-rose-400">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
        >
          {submitting ? "Verifying..." : "Verify MFA & Sign In"}
        </button>
      </form>
    );
  }

  return (
    <form noValidate onSubmit={handleLogin} className="space-y-4">
      <div>
        <label htmlFor="login-email" className="block text-xs font-medium text-slate-300 mb-1">
          Email address
        </label>
        <input
          id="login-email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="alex@fincore.sim"
          className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
        />
      </div>
      <div>
        <label htmlFor="login-password" className="block text-xs font-medium text-slate-300 mb-1">
          Password
        </label>
        <input
          id="login-password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="••••••••••••"
          className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
        />
      </div>
      {error && (
        <p role="alert" className="text-xs text-rose-400">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={submitting}
        className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
      >
        {submitting ? "Signing in..." : "Sign in"}
      </button>
    </form>
  );
}

export function RegisterForm() {
  const router = useRouter();
  const { setSessionFromAuth } = useAuth();

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [countryCode, setCountryCode] = useState("US");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsed = RegisterSchema.safeParse({
      fullName,
      email,
      password,
      phoneNumber: phoneNumber.trim() ? phoneNumber : undefined,
      countryCode,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Please review your registration details");
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest<AuthSessionResponse>("/auth/register", {
        method: "POST",
        body: parsed.data,
      });
      setSessionFromAuth(res);
      router.push("/");
    } catch (err) {
      setError(err instanceof FinCoreApiError ? err.message : "Registration failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form noValidate onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label htmlFor="reg-fullname" className="block text-xs font-medium text-slate-300 mb-1">
          Full legal name (synthetic)
        </label>
        <input
          id="reg-fullname"
          type="text"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          placeholder="Jordan Mercer"
          className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
        />
      </div>
      <div>
        <label htmlFor="reg-email" className="block text-xs font-medium text-slate-300 mb-1">
          Email address
        </label>
        <input
          id="reg-email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="jordan@fincore.sim"
          className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
        />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor="reg-phone" className="block text-xs font-medium text-slate-300 mb-1">
            Phone (optional)
          </label>
          <input
            id="reg-phone"
            type="text"
            value={phoneNumber}
            onChange={(e) => setPhoneNumber(e.target.value)}
            placeholder="+15550199"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
          />
        </div>
        <div>
          <label htmlFor="reg-country" className="block text-xs font-medium text-slate-300 mb-1">
            Country Code
          </label>
          <input
            id="reg-country"
            type="text"
            maxLength={2}
            value={countryCode}
            onChange={(e) => setCountryCode(e.target.value.toUpperCase())}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
          />
        </div>
      </div>
      <div>
        <label htmlFor="reg-password" className="block text-xs font-medium text-slate-300 mb-1">
          Password (min 10 chars, upper/lower/number)
        </label>
        <input
          id="reg-password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
        />
      </div>
      {error && (
        <p role="alert" className="text-xs text-rose-400">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={submitting}
        className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
      >
        {submitting ? "Creating account..." : "Create FinCore Account"}
      </button>
    </form>
  );
}
