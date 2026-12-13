import type { Metadata } from "next";
import "./globals.css";
import { Providers } from "@/lib/auth-context";

export const metadata: Metadata = {
  title: "FinCore | Simulated Digital Wallet & Ledger Platform",
  description:
    "Simulated enterprise digital wallet, double-entry ledger, risk analytics, and agentic operations platform.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
