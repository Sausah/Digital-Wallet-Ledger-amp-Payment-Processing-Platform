"use client";

import React, { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { UpdateProfileSchema, UserDTO } from "@fincore/shared-types";
import { FinCoreApiError } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";

export function ProfileSecurityPanel() {
  const { user, accessToken, authenticatedFetch, setSessionFromAuth, refreshToken } = useAuth();
  const queryClient = useQueryClient();

  const profileQuery = useQuery({
    queryKey: ["users", "me"],
    queryFn: () => authenticatedFetch<{ user: UserDTO }>("/users/me"),
    enabled: Boolean(accessToken),
  });

  const activeUser = profileQuery.data?.user ?? user;

  const [fullName, setFullName] = useState(activeUser?.profile.fullName ?? "");
  const [phoneNumber, setPhoneNumber] = useState(activeUser?.profile.phoneNumber ?? "");
  const [countryCode, setCountryCode] = useState(activeUser?.profile.countryCode ?? "US");
  const [city, setCity] = useState(activeUser?.profile.address?.city ?? "");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [reauthPassword, setReauthPassword] = useState("");
  const [reauthMfaCode, setReauthMfaCode] = useState("");
  const [mfaHint, setMfaHint] = useState<string | null>(null);

  useEffect(() => {
    if (activeUser) {
      setFullName(activeUser.profile.fullName);
      setPhoneNumber(activeUser.profile.phoneNumber ?? "");
      setCountryCode(activeUser.profile.countryCode);
      setCity(activeUser.profile.address?.city ?? "");
    }
  }, [activeUser]);

  const updateMutation = useMutation({
    mutationFn: async () => {
      const parsed = UpdateProfileSchema.safeParse({
        fullName,
        phoneNumber: phoneNumber.trim() ? phoneNumber : null,
        countryCode,
        address: city.trim() ? { city } : {},
      });
      if (!parsed.success) {
        throw new Error(parsed.error.issues[0]?.message ?? "Invalid profile input");
      }
      return authenticatedFetch<{ user: UserDTO }>("/users/me/profile", {
        method: "PATCH",
        body: parsed.data,
      });
    },
    onSuccess: (res) => {
      setErrorMsg(null);
      setStatusMsg("Profile saved to FinCore backend.");
      queryClient.setQueryData(["users", "me"], res);
      if (accessToken && refreshToken) {
        setSessionFromAuth({ accessToken, refreshToken, user: res.user });
      }
    },
    onError: (err) => {
      setStatusMsg(null);
      setErrorMsg(err instanceof Error ? err.message : "Failed to update profile");
    },
  });

  const toggleMfaMutation = useMutation({
    mutationFn: async (enabled: boolean) => {
      const reauth = await authenticatedFetch<{ reauthToken: string }>("/auth/reauth", {
        method: "POST",
        body: {
          password: reauthPassword,
          actionScope: "MFA_TOGGLE",
          ...(reauthMfaCode.trim() ? { mfaCode: reauthMfaCode.trim() } : {}),
        },
      });
      return authenticatedFetch<{ mfaEnabled: boolean; simulatedMfaCodeHint?: string }>(
        "/auth/mfa/toggle",
        {
          method: "POST",
          reauthToken: reauth.reauthToken,
          body: { enabled },
        }
      );
    },
    onSuccess: async (res) => {
      setErrorMsg(null);
      setReauthPassword("");
      setReauthMfaCode("");
      setMfaHint(res.simulatedMfaCodeHint ?? null);
      setStatusMsg(res.mfaEnabled ? "Simulated MFA enabled." : "Simulated MFA disabled.");
      await queryClient.invalidateQueries({ queryKey: ["users", "me"] });
    },
    onError: (err) => {
      setStatusMsg(null);
      setErrorMsg(err instanceof FinCoreApiError ? err.message : "Failed to update MFA");
    },
  });

  if (!activeUser) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-300">
        Please sign in to manage your profile and security settings.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
          <div>
            <h2 className="text-lg font-semibold text-white">Customer Profile & KYC</h2>
            <p className="text-xs text-slate-400">
              Synthetic identity record verified on the server via Zod and audit logged.
            </p>
          </div>
          <div className="flex gap-2 text-xs">
            <span className="rounded-md border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-1 text-emerald-300">
              KYC: {activeUser.profile.kycTier} ({activeUser.profile.kycStatus})
            </span>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            updateMutation.mutate();
          }}
          className="grid grid-cols-1 sm:grid-cols-2 gap-4"
        >
          <div>
            <label htmlFor="profile-fullname" className="block text-xs font-medium text-slate-300 mb-1">
              Full Name
            </label>
            <input
              id="profile-fullname"
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="profile-phone" className="block text-xs font-medium text-slate-300 mb-1">
              Phone Number
            </label>
            <input
              id="profile-phone"
              type="text"
              value={phoneNumber}
              onChange={(e) => setPhoneNumber(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="profile-country" className="block text-xs font-medium text-slate-300 mb-1">
              Country (ISO-2)
            </label>
            <input
              id="profile-country"
              type="text"
              maxLength={2}
              value={countryCode}
              onChange={(e) => setCountryCode(e.target.value.toUpperCase())}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="profile-city" className="block text-xs font-medium text-slate-300 mb-1">
              City
            </label>
            <input
              id="profile-city"
              type="text"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div className="sm:col-span-2 flex justify-end">
            <button
              type="submit"
              disabled={updateMutation.isPending}
              className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              {updateMutation.isPending ? "Saving..." : "Save Profile"}
            </button>
          </div>
        </form>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-white">
            MFA Simulation & Sensitive-Action Re-authentication
          </h2>
          <p className="text-xs text-slate-400">
            Toggling MFA requires fresh password verification to mint a single-use X-Reauth-Token.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="reauth-pw" className="block text-xs font-medium text-slate-300 mb-1">
              Confirm Password
            </label>
            <input
              id="reauth-pw"
              type="password"
              value={reauthPassword}
              onChange={(e) => setReauthPassword(e.target.value)}
              placeholder="Enter password to re-authenticate"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          {activeUser.mfaEnabled && (
            <div>
              <label htmlFor="reauth-mfa" className="block text-xs font-medium text-slate-300 mb-1">
                Current 6-digit MFA Code
              </label>
              <input
                id="reauth-mfa"
                type="text"
                maxLength={6}
                value={reauthMfaCode}
                onChange={(e) => setReauthMfaCode(e.target.value)}
                placeholder="000000"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => toggleMfaMutation.mutate(!activeUser.mfaEnabled)}
            disabled={toggleMfaMutation.isPending || !reauthPassword}
            className="rounded-lg border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 px-4 py-2 text-sm font-medium text-sky-200 disabled:opacity-50"
          >
            {toggleMfaMutation.isPending
              ? "Updating MFA..."
              : activeUser.mfaEnabled
                ? "Disable Simulated MFA"
                : "Enable Simulated MFA"}
          </button>
          {mfaHint && (
            <span className="text-xs font-mono text-emerald-300">
              Current simulated code: {mfaHint}
            </span>
          )}
        </div>

        {statusMsg && <p className="text-xs text-emerald-400">{statusMsg}</p>}
        {errorMsg && (
          <p role="alert" className="text-xs text-rose-400">
            {errorMsg}
          </p>
        )}
      </section>
    </div>
  );
}
