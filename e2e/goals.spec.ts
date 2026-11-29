import { test, expect } from "@playwright/test";

test.describe("Goals", () => {
  test("adds a goal with its progress and expected date, then deletes it", async ({ page }) => {
    const name = `E2E goal ${Date.now()}`;
    await page.goto("/en/dashboard");
    const card = page.getByTestId("goals-card");
    const form = card.getByTestId("goal-new");
    await form.getByLabel("Goal").fill(name);
    await form.getByLabel("Amount").fill("abc");
    await form.getByRole("button", { name: "Add goal" }).click();
    await expect(card.getByText("Invalid amount.")).toBeVisible();

    await form.getByLabel("Amount").fill("999999");
    await form.getByLabel("By (optional)").fill("2030-01-01");
    await form.getByRole("button", { name: "Add goal" }).click();
    const goal = card.getByTestId("goal").filter({ hasText: name });
    await expect(goal).toBeVisible();
    await expect(goal.getByRole("progressbar")).toBeVisible();
    await expect(goal.getByText(/to go/)).toBeVisible();
    await expect(goal.getByText(/by Jan|by 01\/2030|2030/)).toBeVisible();

    await goal.getByRole("button", { name: "Delete" }).click();
    await expect(card.getByTestId("goal").filter({ hasText: name })).toHaveCount(0);
  });
});
