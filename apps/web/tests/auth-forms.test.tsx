import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LoginForm, RegisterForm } from "@/components/AuthForms";
import { Providers } from "@/lib/auth-context";

const pushMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock }),
  usePathname: () => "/login",
}));

describe("FinCore Frontend Auth Forms", () => {
  beforeEach(() => {
    pushMock.mockReset();
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("validates login email/password client-side with Zod before fetching", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    render(
      <Providers>
        <LoginForm />
      </Providers>
    );

    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: "invalid-email" },
    });
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("transitions to simulated MFA challenge and completes login", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            mfaRequired: true,
            challengeToken: "challenge_token_1234567890",
            simulatedMfaCodeHint: "654321",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            mfaRequired: false,
            accessToken: "acc_token_1234567890",
            refreshToken: "ref_token_1234567890",
            expiresInSeconds: 900,
            user: {
              id: "user-1",
              email: "mfa@fincore.sim",
              role: "CUSTOMER",
              status: "ACTIVE",
              mfaEnabled: true,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
              profile: {
                userId: "user-1",
                fullName: "MFA Tester",
                phoneNumber: null,
                kycTier: "TIER_1",
                kycStatus: "VERIFIED",
                countryCode: "US",
                address: {},
                updatedAt: new Date().toISOString(),
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

    render(
      <Providers>
        <LoginForm />
      </Providers>
    );

    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: "mfa@fincore.sim" },
    });
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: "Password123!" },
    });
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));

    expect(await screen.findByText(/654321/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/6-digit MFA code/i), {
      target: { value: "654321" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Verify MFA/i }));

    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/"));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("enforces strong password rules on registration form", async () => {
    render(
      <Providers>
        <RegisterForm />
      </Providers>
    );

    fireEvent.change(screen.getByLabelText(/Full legal name/i), {
      target: { value: "Test Customer" },
    });
    fireEvent.change(screen.getByLabelText(/Email address/i), {
      target: { value: "new@fincore.sim" },
    });
    fireEvent.change(screen.getByLabelText(/Password/i), {
      target: { value: "weak" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Create FinCore Account/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/at least 10 characters/i);
  });
});
