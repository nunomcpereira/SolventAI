import { test, expect } from "@playwright/test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makePayslipPdf, sendysRows } from "../fixtures/payslips/makePayslipPdf.js";

// Flow: point the app at a folder of (synthetic) payslips, see them read, summarised and
// charted, then disconnect so other specs see the original data.
test.describe("Payslips", () => {
  let folder: string;

  test.beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), "e2e-payslips-"));
    mkdirSync(join(folder, "2026"));
    for (const [file, period] of [["01 - Janeiro.pdf", "2026-01"], ["02 - Fevereiro.pdf", "2026-02"], ["03 - Março.pdf", "2026-03"]] as const) {
      writeFileSync(join(folder, "2026", file), await makePayslipPdf(sendysRows(period)));
    }
    writeFileSync(join(folder, "2026", "annual statement.pdf"), await makePayslipPdf([["Annual tax statement"]]));
  });

  test.afterAll(() => rmSync(folder, { recursive: true, force: true }));

  test("reads a payslip folder set in the settings and shows the latest payslip and yearly history", async ({ page }) => {
    await page.goto("/en/income");
    await expect(page.getByRole("heading", { name: "Payslips", level: 1 })).toBeVisible();
    await expect(page.getByText("Set your payslip folder in the settings to read your payslips.")).toBeVisible();
    await page.getByRole("link", { name: "Change folder in settings" }).click();
    await expect(page).toHaveURL(/\/en\/settings#payslips$/);

    const settings = page.locator("section#payslips");
    await settings.getByLabel("Folder path").fill(join(folder, "missing"));
    await settings.getByRole("button", { name: "Save and read" }).click();
    await expect(settings.getByRole("alert")).toContainText("Folder not found.");

    await settings.getByLabel("Folder path").fill(folder);
    await settings.getByRole("button", { name: "Save and read" }).click();
    await expect(settings.getByRole("status")).toContainText("Folder saved and read.");
    await expect(settings.getByLabel("Folder path")).toHaveValue(folder);

    await page.goto("/en/income");
    await expect(page.getByText(folder)).toBeVisible();
    await expect(page.getByText(/3 payslips read · 1 to review/)).toBeVisible();

    await page.getByText("Files not used (1)").click();
    await expect(page.getByText("2026/annual statement.pdf")).toBeVisible();
    await expect(page.getByText("Not readable · Not a recognised payslip")).toBeVisible();

    const latest = page.locator("section").filter({ has: page.getByRole("heading", { name: "Latest payslip" }) });
    await expect(latest).toContainText("Example Employer Lda");
    await expect(latest.getByRole("definition").filter({ hasText: "3,200.00" })).toBeVisible();

    const salary = page.locator("section").filter({ has: page.getByRole("heading", { name: "Recurring salary" }) });
    await expect(salary).toContainText("2,270.00");

    const history = page.locator("section").filter({ has: page.getByRole("heading", { name: "Pay over the years" }) });
    await expect(history.getByRole("rowheader", { name: "2026" })).toBeVisible();
    await expect(history.getByRole("img", { name: "Average monthly gross and net pay per year" })).toBeVisible();

    await history.getByRole("button", { name: "Show the months of 2026" }).click();
    await expect(history.getByRole("rowheader", { name: "March", exact: true })).toBeVisible();
    const link = history.getByRole("link", { name: "Download payslip: 03 - Março.pdf" });
    const download = await link.getAttribute("href");
    const response = await page.request.get(download!);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe("application/pdf");
    expect((await response.body()).subarray(0, 5).toString()).toBe("%PDF-");
    await expect(history.getByRole("rowheader", { name: /^All years/ })).toBeVisible();

    await history.getByRole("button", { name: "Leave out of history: 02 - Fevereiro.pdf" }).click();
    await expect(page.getByRole("status")).toContainText("Payslip left out of the history.");
    await expect(page.getByText(/2 payslips read/)).toBeVisible();
    await page.getByText("Left out of history (1)").click();
    await expect(page.getByText("2026/02 - Fevereiro.pdf")).toBeVisible();
    await page.getByRole("button", { name: "Put back" }).click();
    await expect(page.getByRole("status")).toContainText("Payslip back in the history.");
    await expect(page.getByText(/3 payslips read/)).toBeVisible();

    // The year stays open across the round trip.
    await expect(history.getByRole("rowheader", { name: "March", exact: true })).toBeVisible();
    await history.getByRole("button", { name: "Show the months of 2026" }).click();
    await expect(history.getByRole("rowheader", { name: "March", exact: true })).toBeHidden();

    await page.goto("/en/settings#payslips");
    const storage = page.locator("section#payslips");
    await expect(storage.getByRole("radio", { name: /Reference the files in the folder/ })).toBeChecked();
    await storage.getByRole("radio", { name: /Keep a copy in the database/ }).check();
    await storage.getByRole("button", { name: "Save choice" }).click();
    await expect(storage.getByRole("status")).toContainText("Storage choice saved.");
    await expect(storage).toContainText("3 PDFs stored in the database");
    await storage.getByRole("radio", { name: /Reference the files in the folder/ }).check();
    await storage.getByRole("button", { name: "Save choice" }).click();
    await expect(storage.getByRole("status")).toContainText("Storage choice saved.");
    await expect(storage).not.toContainText("PDFs stored in the database");

    await page.locator("section#payslips").getByRole("button", { name: "Disconnect" }).click();
    await expect(page.locator("section#payslips")).toContainText("Payslip reading is off.");
    await page.goto("/en/income");
    await expect(page.getByText("Set your payslip folder in the settings to read your payslips.")).toBeVisible();
  });
});
