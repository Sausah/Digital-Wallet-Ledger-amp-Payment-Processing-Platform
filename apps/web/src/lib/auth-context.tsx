"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthSessionResponse, UserDTO } from "@fincore/shared-types";
import { apiRequest, FinCoreApiError } from "./api-client";

interface SessionState {
  accessToken: string | null;
  refreshToken: string | null;
  user: UserDTO | null;
}

interface AuthContextValue extends SessionState {
  isHydrated: boolean;
  setSessionFromAuth: (res: AuthSessionResponse) => void;
  refreshSession: () => Promise<string | null>;
  logout: () => Promise<void>;
  authenticatedFetch: <T>(
    path: string,
    opts?: {
      method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
      body?: unknown;
      reauthToken?: string | null;
      idempotencyKey?: string | null;
      signal?: AbortSignal;
    }
  ) => Promise<T>;
}

const STORAGE_KEY = "fincore_sim_session_v1";

const AuthContext = createContext<AuthContextValue | null>(null);

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: 1,
            staleTime: 15_000,
          },
        },
      })
  );

  const [session, setSession] = useState<SessionState>({
    accessToken: null,
    refreshToken: null,
    user: null,
  });
  const [isHydrated, setIsHydrated] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as SessionState;
        setSession(parsed);
      }
    } catch {
      window.localStorage.removeItem(STORAGE_KEY);
    } finally {
      setIsHydrated(true);
    }
  }, []);

  const persistSession = useCallback((next: SessionState) => {
    setSession(next);
    if (typeof window !== "undefined") {
      if (next.accessToken && next.user) {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } else {
        window.localStorage.removeItem(STORAGE_KEY);
      }
    }
  }, []);

  const setSessionFromAuth = useCallback(
    (res: AuthSessionResponse) => {
      if (res.accessToken && res.refreshToken && res.user) {
        persistSession({
          accessToken: res.accessToken,
          refreshToken: res.refreshToken,
          user: res.user,
        });
      }
    },
    [persistSession]
  );

  const refreshSession = useCallback(async (): Promise<string | null> => {
    if (!session.refreshToken) return null;
    try {
      const res = await apiRequest<AuthSessionResponse>("/auth/refresh", {
        method: "POST",
        body: { refreshToken: session.refreshToken },
      });
      if (res.accessToken && res.refreshToken && res.user) {
        persistSession({
          accessToken: res.accessToken,
          refreshToken: res.refreshToken,
          user: res.user,
        });
        return res.accessToken;
      }
      return null;
    } catch {
      persistSession({ accessToken: null, refreshToken: null, user: null });
      return null;
    }
  }, [persistSession, session.refreshToken]);

  const logout = useCallback(async () => {
    try {
      if (session.accessToken && session.refreshToken) {
        await apiRequest("/auth/logout", {
          method: "POST",
          accessToken: session.accessToken,
          body: { refreshToken: session.refreshToken },
        });
      }
    } catch {
      // Clear local session regardless of server logout status
    } finally {
      persistSession({ accessToken: null, refreshToken: null, user: null });
      queryClient.clear();
    }
  }, [persistSession, queryClient, session.accessToken, session.refreshToken]);

  const authenticatedFetch = useCallback(
    async <T,>(
      path: string,
      opts: {
        method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
        body?: unknown;
        reauthToken?: string | null;
        idempotencyKey?: string | null;
        signal?: AbortSignal;
      } = {}
    ): Promise<T> => {
      try {
        return await apiRequest<T>(path, {
          ...opts,
          accessToken: session.accessToken,
        });
      } catch (err) {
        if (err instanceof FinCoreApiError && err.status === 401 && session.refreshToken) {
          const newAccess = await refreshSession();
          if (newAccess) {
            return apiRequest<T>(path, {
              ...opts,
              accessToken: newAccess,
            });
          }
        }
        throw err;
      }
    },
    [refreshSession, session.accessToken, session.refreshToken]
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      ...session,
      isHydrated,
      setSessionFromAuth,
      refreshSession,
      logout,
      authenticatedFetch,
    }),
    [authenticatedFetch, isHydrated, logout, refreshSession, session, setSessionFromAuth]
  );

  return (
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
    </QueryClientProvider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside Providers");
  return ctx;
}
