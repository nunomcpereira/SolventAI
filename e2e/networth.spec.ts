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
    await card.getByTestId("asset-new").getByRole("button", { name: "Add asset" }).click();
    const row = card.getByTestId("asset-row").filter({ has: page.locator(`input[value="${name}"]`) });
    await expect(row).toHaveCount(1);
    await expect(row.getByText(/Value today/)).toBeVisible();

    // A map point is optional; estimating needs a municipality and an area, and says when INE is away.
    await row.getByRole("button", { name: "Recalculate this one" }).click();
    await expect(page.getByTestId("asset-estimate-notice")).toHaveText("Enter the area in m² to estimate.");
    const row2 = page.getByTestId("asset-row").filter({ has: page.locator(`input[value="${name}"]`) });
    await row2.getByLabel("Municipality").fill("Lisboa");
    await row2.getByLabel("Area (m²)").fill("90");
    await row2.getByRole("button", { name: "Recalculate this one" }).click();
    await expect(page.getByTestId("asset-estimate-notice")).toHaveText("INE didn't answer and there's no saved €/m². Enter the zone's €/m².");
    // With the zone's price per m² saved, recalculating works without INE.
    const row3 = page.getByTestId("asset-row").filter({ has: page.locator(`input[value="${name}"]`) });
    await row3.getByLabel("Zone €/m²").fill("2500");
    await row3.getByLabel("€/m² source").fill("Test source");
    await row3.getByRole("button", { name: "Save" }).click();
    await page.getByTestId("assets-recalculate").click();
    await expect(page.getByTestId("asset-estimate-notice")).toContainText("Recalculated");
    await expect(page.getByText(/Test source: .*2,?500.*90 m²/)).toBeVisible();
    await expect(page.getByTestId("asset-row").filter({ has: page.locator('input[name="municipality"][value="Lisboa"]') })).toHaveCount(1);

    await page.goto("/en/dashboard");
    await expect(page.getByRole("heading", { name: "Net worth", exact: true })).toBeVisible();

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
    const date = await page.locator('input[name="date"]').inputValue();
    const until = `${Number(date.slice(0, 4)) + 2}${date.slice(4)}`;
    await page.getByLabel("Repeat every year until").fill(until);
    await page.getByRole("button", { name: "Add event" }).click();
    await expect(page.getByRole("link", { name: `${scenarioName} (1 events)` })).toBeVisible();

    const effects = page.getByTestId("prepayment-effects");
    await expect(effects).toBeVisible();
    await expect(effects.getByText("Interest saved")).toBeVisible();
    await expect(effects.getByText("Leaves the account")).toBeVisible();
    // Three yearly prepayments, each on what the previous left, plus a total.
    await expect(effects.locator("tbody tr")).toHaveCount(3);
    await expect(effects.getByText("Total", { exact: true })).toBeVisible();
    await expect(page.getByText(/\(every year until /)).toBeVisible();
    await expect(page.getByText(`Liquidity — ${scenarioName} without prepayments`)).toBeVisible();

    await page.locator("li", { hasText: scenarioName }).getByRole("button", { name: "Delete" }).click();
    await expect(page.locator("li", { hasText: scenarioName })).toHaveCount(0);
  });
});

test("the emergency fund months can be changed and turned off", async ({ page }) => {
  await page.goto("/en/simulation");
  const picker = page.getByLabel("Emergency fund");
  await expect(picker).toHaveValue("6");
  await picker.selectOption("0");
  await expect(page.getByLabel("Emergency fund")).toHaveValue("0");
  await page.reload();
  await expect(page.getByLabel("Emergency fund")).toHaveValue("0");
  await page.getByLabel("Emergency fund").selectOption("6");
  await expect(page.getByLabel("Emergency fund")).toHaveValue("6");
});
