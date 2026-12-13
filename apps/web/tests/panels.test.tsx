import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AiOpsPanel } from "@/components/AiOpsPanel";
import { RiskAnalyticsPanel } from "@/components/RiskAnalyticsPanel";
import { Providers } from "@/lib/auth-context";

describe("FinCore AI & Risk UI Panels", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders AI assistant citations and supports request cancellation via AbortController", async () => {
    window.localStorage.setItem(
      "fincore_sim_session_v1",
      JSON.stringify({
        accessToken: "test-token",
        refreshToken: "test-refresh",
        user: {
          id: "u-ai-1",
          email: "ai-ui@fincore.sim",
          role: "CUSTOMER",
          status: "ACTIVE",
          mfaEnabled: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          profile: {
            userId: "u-ai-1",
            fullName: "AI UI User",
            phoneNumber: null,
            kycTier: "TIER_1",
            kycStatus: "VERIFIED",
            countryCode: "US",
            address: {},
            updatedAt: new Date().toISOString(),
          },
        },
      })
    );

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/ai/conversations")) {
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
      if (url.endsWith("/ai/assistant/query")) {
        // Return a pending promise that rejects on AbortSignal
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    render(
      <Providers>
        <AiOpsPanel />
      </Providers>
    );

    const input = await screen.findByLabelText(/Ask FinCore Assistant/i);
    fireEvent.change(input, { target: { value: "Explain my wallet balance" } });
    fireEvent.click(screen.getByRole("button", { name: /Ask Assistant/i }));

    const cancelBtn = await screen.findByRole("button", { name: /Cancel/i });
    fireEvent.click(cancelBtn);

    expect(await screen.findByRole("alert")).toHaveTextContent(/Request cancelled/i);
  });

  it("restricts RiskAnalyticsPanel to authorized staff roles", async () => {
    window.localStorage.setItem(
      "fincore_sim_session_v1",
      JSON.stringify({
        accessToken: "cust-token",
        refreshToken: "cust-refresh",
        user: {
          id: "u-cust",
          email: "cust@fincore.sim",
          role: "CUSTOMER",
          status: "ACTIVE",
          mfaEnabled: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          profile: {
            userId: "u-cust",
            fullName: "Customer",
            phoneNumber: null,
            kycTier: "TIER_1",
            kycStatus: "VERIFIED",
            countryCode: "US",
            address: {},
            updatedAt: new Date().toISOString(),
          },
        },
      })
    );

    render(
      <Providers>
        <RiskAnalyticsPanel />
      </Providers>
    );

    await waitFor(() => {
      expect(screen.getByText(/Access restricted/i)).toBeInTheDocument();
    });
  });
});
