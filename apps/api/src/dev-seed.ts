import bcrypt from "bcryptjs";
import { UserRole } from "@fincore/shared-types";
import { AuthRepository } from "./modules/auth/auth.repository";
import { LedgerRepository } from "./modules/ledger/ledger.repository";
import { RiskRepository } from "./modules/risk/risk.repository";

const DEMO_USERS: Array<{
  email: string;
  role: UserRole;
  fullName: string;
  countryCode: string;
}> = [
  { email: "customer@fincore.sim", role: "CUSTOMER", fullName: "Demo Customer", countryCode: "US" },
  { email: "support@fincore.sim", role: "SUPPORT_AGENT", fullName: "Demo Support Agent", countryCode: "US" },
  { email: "analyst@fincore.sim", role: "OPERATIONS_ANALYST", fullName: "Demo Operations Analyst", countryCode: "US" },
  { email: "finance@fincore.sim", role: "FINANCE_ADMIN", fullName: "Demo Finance Admin", countryCode: "US" },
  { email: "admin@fincore.sim", role: "PLATFORM_ADMIN", fullName: "Demo Platform Admin", countryCode: "US" },
];

export async function seedMemoryPreviewData(
  authRepo: AuthRepository,
  ledgerRepo: LedgerRepository,
  riskRepo: RiskRepository
): Promise<void> {
  const passwordHash = await bcrypt.hash("FinCoreSim123!", 8);
  let customerId = "";
  let customerWalletId = "";

  for (const demo of DEMO_USERS) {
    const user = await authRepo.createUserWithProfile({
      email: demo.email,
      passwordHash,
      role: demo.role,
      fullName: demo.fullName,
      countryCode: demo.countryCode,
    });
    if (demo.role === "CUSTOMER") {
      customerId = user.id;
      const usdWallet = await ledgerRepo.createWallet({
        ownerUserId: user.id,
        accountNumber: "FC-USD-DEMO0001",
        walletType: "CUSTOMER",
        currency: "USD",
      });
      customerWalletId = usdWallet.id;
      const clearing = await ledgerRepo.ensureSystemWallet("SYSTEM_CLEARING", "USD");
      await ledgerRepo.postBalancedTransaction({
        referenceCode: "DEP-DEMO-0001",
        txType: "DEPOSIT",
        idempotencyKey: "demo-seed-dep-1",
        initiatedByUserId: user.id,
        description: "Initial synthetic demo funding",
        postings: [
          { walletId: clearing.id, entryType: "DEBIT", amount: "1250.0000", currency: "USD" },
          { walletId: usdWallet.id, entryType: "CREDIT", amount: "1250.0000", currency: "USD" },
        ],
        correlationId: "demo-seed",
        actorRole: "CUSTOMER",
      });
    }
  }

  if (customerId && customerWalletId) {
    await riskRepo.createAlert({
      userId: customerId,
      walletId: customerWalletId,
      alertType: "HIGH_AMOUNT_THRESHOLD",
      severity: "MEDIUM",
      riskScore: "35.00",
      ruleTriggers: [
        {
          ruleCode: "DEMO_BASELINE_ALERT",
          weight: "35.00",
          detail: "Synthetic demo alert ready for analyst triage",
        },
      ],
    });
  }
}
