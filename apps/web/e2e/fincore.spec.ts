import { expect, test } from "@playwright/test";

test.describe("FinCore End-to-End Critical Path", () => {
  test("customer registers, opens USD wallet, deposits, and queries AI assistant", async ({ page }) => {
    const uniqueEmail = `e2e_${Date.now()}@fincore.sim`;

    await page.goto("/register");
    await page.getByLabel(/Full legal name/i).fill("Playwright Customer");
    await page.getByLabel(/Email address/i).fill(uniqueEmail);
    await page.getByLabel(/Password/i).fill("Password123!");
    await page.getByRole("button", { name: /Create FinCore Account/i }).click();

    await expect(page).toHaveURL("/");
    await expect(page.getByText(/Welcome back, Playwright Customer/i)).toBeVisible();

    await page.getByRole("link", { name: /Wallets & Banking/i }).click();
    await expect(page).toHaveURL("/wallets");

    await page.getByRole("button", { name: /Open Wallet/i }).click();
    await expect(page.getByText(/0\.0000/)).toBeVisible();

    await page.getByLabel(/Amount \(USD\)/i).fill("150.00");
    await page.getByRole("button", { name: /Submit Simulated Deposit/i }).click();
    await expect(page.getByText(/150\.0000/)).toBeVisible();

    await page.getByRole("link", { name: /AI Assistant & Agents/i }).click();
    await expect(page).toHaveURL("/ai");
    await page.getByLabel(/Ask FinCore Assistant/i).fill("What is my USD wallet balance?");
    await page.getByRole("button", { name: /Ask Assistant/i }).click();
    await expect(page.getByText(/fincore-mock-v1|Based on your authorized/i)).toBeVisible();
  });
});
