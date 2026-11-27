import { test, expect } from "@playwright/test";

test.describe("Net worth and prepayment effects", () => {
  test("an asset counts towards net worth on the dashboard and in the simulation", async ({ page }) => {
    const name = `E2E Home ${Date.now()}`;
    await page.goto("/en/accounts");
    const card = page.getByTestId("assets-card");
    const form = card.getByTestId("asset-new");
    await form.getByLabel("Name").fill(name);
    await form.getByLabel(/^Value \(/).fill("abc");
    await form.getByRole("button", { name: "Add asset" }).click();
    await expect(card.getByText("Invalid value.")).toBeVisible();

    await card.getByTestId("asset-new").getByLabel("Name").fill(name);
    await card.getByTestId("asset-new").getByLabel(/^Value \(/).fill("250000");
    await card.getByTestId("asset-new").getByLabel("Yearly change (%)").fill("3");
    await card.getByTestId("asset-new").getByRole("button", { name: "Add asset" }).click();
    const row = card.getByTestId("asset-row").filter({ has: page.locator(`input[value="${name}"]`) });
    await expect(row).toHaveCount(1);
    await expect(row.getByText(/Value today/)).toBeVisible();

    await page.goto("/en/dashboard");
    await expect(page.getByText("Net worth", { exact: true })).toBeVisible();

    await page.goto("/en/simulation");
    await expect(page.getByTestId("net-worth-card")).toBeVisible();
    await expect(page.getByRole("cell", { name: "Assets (home, car…)" })).toBeVisible();

    // Clean up.
    await page.goto("/en/accounts");
    await page.getByTestId("asset-row").filter({ has: page.locator(`input[value="${name}"]`) }).getByRole("button", { name: "Delete" }).click();
    await expect(page.getByTestId("asset-row").filter({ has: page.locator(`input[value="${name}"]`) })).toHaveCount(0);
  });

  test("a prepayment shows its effect and the liquidity without it", async ({ page }) => {
    const scenarioName = `E2E Prepay ${Date.now()}`;
    await page.goto("/en/simulation");
    await page.getByPlaceholder("New scenario name").fill(scenarioName);
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await page.getByRole("link", { name: new RegExp(scenarioName) }).click();
    await page.getByLabel("Event type").selectOption("prepayment");
    await page.locator('input[name="amount"]').fill("5000");
    await page.getByRole("button", { name: "Add event" }).click();
    await expect(page.getByRole("link", { name: `${scenarioName} (1 events)` })).toBeVisible();

    const effects = page.getByTestId("prepayment-effects");
    await expect(effects).toBeVisible();
    await expect(effects.getByText("Interest saved")).toBeVisible();
    await expect(effects.getByText("Leaves the account")).toBeVisible();
    await expect(page.getByText(`Liquidity — ${scenarioName} without prepayments`)).toBeVisible();

    await page.locator("li", { hasText: scenarioName }).getByRole("button", { name: "Delete" }).click();
    await expect(page.locator("li", { hasText: scenarioName })).toHaveCount(0);
  });
});
