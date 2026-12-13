"use client";

import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PaginationMeta, USER_ROLES, UserDTO, UserRole } from "@fincore/shared-types";
import { FinCoreApiError } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";

interface AuditLogDTO {
  id: string;
  correlationId: string;
  actorUserId: string | null;
  actorRole: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  createdAt: string;
}

export function AdminDirectoryPanel() {
  const { user, authenticatedFetch } = useAuth();
  const queryClient = useQueryClient();
  const [roleFilter, setRoleFilter] = useState<string>("");
  const [adminPassword, setAdminPassword] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);

  const isStaff =
    user &&
    ["SUPPORT_AGENT", "OPERATIONS_ANALYST", "FINANCE_ADMIN", "PLATFORM_ADMIN"].includes(user.role);
  const canReadAudit =
    user && ["OPERATIONS_ANALYST", "FINANCE_ADMIN", "PLATFORM_ADMIN"].includes(user.role);

  const usersQuery = useQuery({
    queryKey: ["admin", "users", roleFilter],
    queryFn: () => {
      const qs = roleFilter ? `?role=${encodeURIComponent(roleFilter)}` : "";
      return authenticatedFetch<{ data: UserDTO[]; pagination: PaginationMeta }>(`/users${qs}`);
    },
    enabled: Boolean(isStaff),
  });

  const auditQuery = useQuery({
    queryKey: ["admin", "audit-logs"],
    queryFn: () =>
      authenticatedFetch<{ data: AuditLogDTO[]; pagination: PaginationMeta }>("/audit-logs?limit=15"),
    enabled: Boolean(canReadAudit),
  });

  const roleMutation = useMutation({
    mutationFn: async ({ targetUserId, nextRole }: { targetUserId: string; nextRole: UserRole }) => {
      const reauth = await authenticatedFetch<{ reauthToken: string }>("/auth/reauth", {
        method: "POST",
        body: { password: adminPassword, actionScope: "ROLE_ASSIGNMENT" },
      });
      return authenticatedFetch<{ user: UserDTO }>(`/users/${targetUserId}/role`, {
        method: "PATCH",
        reauthToken: reauth.reauthToken,
        body: { role: nextRole },
      });
    },
    onSuccess: async (res) => {
      setFeedback(`Updated role for ${res.user.email} to ${res.user.role}.`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin", "users"] }),
        queryClient.invalidateQueries({ queryKey: ["admin", "audit-logs"] }),
      ]);
    },
    onError: (err) => {
      setFeedback(err instanceof FinCoreApiError ? err.message : "Failed to update role");
    },
  });

  if (!isStaff) {
    return (
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-6 text-sm text-amber-200">
        Access restricted: staff or administrator RBAC role required.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-white">User Directory & RBAC</h2>
            <p className="text-xs text-slate-400">
              Server-enforced role filtering and Platform Admin role assignment.
            </p>
          </div>
          <select
            aria-label="Filter by role"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
          >
            <option value="">All Roles</option>
            {USER_ROLES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>

        {user?.role === "PLATFORM_ADMIN" && (
          <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 flex flex-wrap items-center gap-3">
            <label htmlFor="admin-reauth-pw" className="text-xs text-slate-300">
              Admin password (for role change re-auth):
            </label>
            <input
              id="admin-reauth-pw"
              type="password"
              value={adminPassword}
              onChange={(e) => setAdminPassword(e.target.value)}
              placeholder="Confirm password"
              className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-white"
            />
          </div>
        )}

        {feedback && <p className="text-xs text-emerald-300">{feedback}</p>}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="py-2 pr-4">User</th>
                <th className="py-2 pr-4">Role</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2 pr-4">MFA</th>
                {user?.role === "PLATFORM_ADMIN" && <th className="py-2">Assign Role</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {usersQuery.data?.data.map((u) => (
                <tr key={u.id}>
                  <td className="py-2.5 pr-4">
                    <div className="font-medium text-white">{u.profile.fullName}</div>
                    <div className="text-slate-400">{u.email}</div>
                  </td>
                  <td className="py-2.5 pr-4 font-mono text-sky-300">{u.role}</td>
                  <td className="py-2.5 pr-4">{u.status}</td>
                  <td className="py-2.5 pr-4">{u.mfaEnabled ? "Enabled" : "Off"}</td>
                  {user?.role === "PLATFORM_ADMIN" && (
                    <td className="py-2.5">
                      <select
                        aria-label={`Role for ${u.email}`}
                        disabled={!adminPassword || roleMutation.isPending}
                        value={u.role}
                        onChange={(e) =>
                          roleMutation.mutate({
                            targetUserId: u.id,
                            nextRole: e.target.value as UserRole,
                          })
                        }
                        className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white disabled:opacity-40"
                      >
                        {USER_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {canReadAudit && (
        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-3">
          <h2 className="text-lg font-semibold text-white">Immutable Audit Trail</h2>
          <div className="space-y-2">
            {auditQuery.data?.data.map((log) => (
              <div
                key={log.id}
                className="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2"
              >
                <div>
                  <span className="font-mono text-emerald-300">{log.action}</span>{" "}
                  <span className="text-slate-400">
                    ({log.resourceType}
                    {log.resourceId ? `:${log.resourceId.slice(0, 8)}` : ""})
                  </span>
                </div>
                <div className="text-slate-400 font-mono">
                  corr={log.correlationId.slice(0, 8)} • {new Date(log.createdAt).toLocaleString()}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
