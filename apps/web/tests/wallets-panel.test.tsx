import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WalletsPanel } from "@/components/WalletsPanel";
import { Providers } from "@/lib/auth-context";

describe("FinCore WalletsPanel UI", () => {
  beforeEach(() => {
    window.localStorage.setItem(
      "fincore_sim_session_v1",
      JSON.stringify({
        accessToken: "test-access-token",
        refreshToken: "test-refresh-token",
        user: {
          id: "u-1",
          email: "wallet-ui@fincore.sim",
          role: "CUSTOMER",
          status: "ACTIVE",
          mfaEnabled: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          profile: {
            userId: "u-1",
            fullName: "Wallet UI User",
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
    vi.restoreAllMocks();
  });

  it("renders fetched wallet balances and validates deposit amount client-side", async () => {
    const walletPayload = {
      data: [
        {
          id: "w-1",
          ownerUserId: "u-1",
          accountNumber: "FC-USD-ABCD1234",
          walletType: "CUSTOMER",
          currency: "USD",
          status: "ACTIVE",
          balance: "250.0000",
          version: 2,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
      pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
    };

    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/wallets")) {
        return new Response(JSON.stringify(walletPayload), { status: 200 });
      }
      if (url.endsWith("/beneficiaries")) {
        return new Response(
          JSON.stringify({ data: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 1 } }),
          { status: 200 }
        );
      }
      if (url.includes("/entries")) {
        return new Response(
          JSON.stringify({ data: [], pagination: { page: 1, limit: 25, total: 0, totalPages: 1 } }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    render(
      <Providers>
        <WalletsPanel />
      </Providers>
    );

    const matches = await screen.findAllByText(/FC-USD-ABCD1234/);
    expect(matches.length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/250\.0000/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Amount \(USD\)/i), {
      target: { value: "-10" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Submit Simulated Deposit/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/non-negative decimal/i);
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith("/deposit"))).toBe(false);
    });
  });
});
