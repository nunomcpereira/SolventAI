import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, rmSync, utimesSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env["SOLVENT_DB_PATH"] = ":memory:";
  process.env["SOLVENT_PAYSLIP_FOLDER"] = "";
});
vi.mock("server-only", () => ({}));
vi.mock("./seed.js", () => ({ ensureSeeded: async () => {} }));

import { getDb } from "./db.js";
import {
  applySalaryEstimate,
  applyExtraPay,
  applyTaxSettlement,
  clearCareerStatement,
  clearPayslipFolder,
  clearTaxYears,
  importCareerStatement,
  importTaxYears,
  excludePayslip,
  getIncomeView,
  includePayslip,
  getPayslipFolderSetting,
  PayslipFolderError,
  readPayslipFile,
  setPayslipStorage,
  scanPayslips,
  setPayslipFolder,
} from "./payslipService.js";
import { createSqliteAccountRepository, createSqliteExpenseRepository, createSqliteIncomeRepository } from "../db/repositories/index.js";
import { parseAccount } from "../../domain/accounts/account.js";
import { parseIncome } from "../../domain/income/income.js";
import { parseExpense } from "../../domain/expenses/expense.js";
import { makePayslipPdf, sendysRows } from "../../../fixtures/payslips/makePayslipPdf.js";

let folder: string;

async function writeSlip(relPath: string, period: string, base?: string) {
  const full = join(folder, relPath);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, await makePayslipPdf(sendysRows(period, base)));
}

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "payslips-"));
  const db = await getDb();
  for (const table of ["expenses", "payslips", "payslip_exclusions", "declared_career_years", "tax_years", "payslip_plan_links", "payslip_folder", "payslip_settings", "payslip_files", "accounts", "incomes", "entity_history"]) db.exec(`DELETE FROM ${table}`);
  const base = { currency: "EUR", minimumReserve: { minorUnits: "0", currency: "EUR" }, active: true };
  await createSqliteAccountRepository(db).save(
    parseAccount({ ...base, id: "main", name: "Main", type: "checking", initialBalance: { minorUnits: "0", currency: "EUR" }, isDefault: true }),
  );
});

afterEach(() => {
  process.env["SOLVENT_PAYSLIP_FOLDER"] = "";
  rmSync(folder, { recursive: true, force: true });
});

describe("payslipService", () => {
  it("reads every PDF in the folder tree and reports what it couldn't use", async () => {
    await writeSlip("2026/01 - Janeiro.pdf", "2026-01");
    await writeSlip("2026/02 - Fevereiro.pdf", "2026-02");
    await writeSlip("2026/03 - Março.pdf", "2026-03", "3.100,00");
    copyFileSync(join(folder, "2026/01 - Janeiro.pdf"), join(folder, "copy of january.pdf"));
    writeFileSync(join(folder, "2026/notes.pdf"), await makePayslipPdf([["Declaração anual"]]));
    writeFileSync(join(folder, "2026/broken.pdf"), "not a pdf");
    writeFileSync(join(folder, "2026/readme.txt"), "ignored");

    await setPayslipFolder(folder);
    const view = await getIncomeView();

    expect(view.folder).toBe(folder);
    expect(view.counts).toEqual({ ok: 3, mismatch: 0, unreadable: 2, duplicate: 1 });
    expect(view.problems).toEqual(
      expect.arrayContaining([
        { filePath: "copy of january.pdf", status: "duplicate", detail: "2026/01 - Janeiro.pdf" },
        expect.objectContaining({ filePath: "2026/notes.pdf", status: "unreadable", detail: "unknown_layout", fileId: expect.stringMatching(/^[0-9a-f]{64}$/) }),
        expect.objectContaining({ filePath: "2026/broken.pdf", status: "unreadable", detail: "read_error" }),
      ]),
    );
    // Duplicates are only reported; an unreadable file can be ignored like an excluded payslip.
    expect(view.problems.find((p) => p.status === "duplicate")?.fileId).toBeUndefined();
    await excludePayslip(view.problems.find((p) => p.filePath === "2026/notes.pdf")!.fileId!);
    const after = await getIncomeView();
    expect(after.problems.map((p) => p.filePath)).not.toContain("2026/notes.pdf");
    expect(after.excluded.map((p) => p.filePath)).toContain("2026/notes.pdf");
    expect(view.history?.years).toHaveLength(1);
    expect(view.latest.map((p) => p.period)).toEqual(["2026-03"]);
    expect(view.latest[0]?.netBank.toDecimalString()).toBe("2370.00");
    expect(view.estimate?.netBank.toDecimalString()).toBe("2270.00");
    expect(view.estimate?.mealCard.toDecimalString()).toBe("200.00");
  });

  it("re-reads only files that changed, and forgets deleted ones", async () => {
    await writeSlip("a.pdf", "2026-01");
    await writeSlip("b.pdf", "2026-02");
    await setPayslipFolder(folder);
    const before = (await getDb()).prepare("SELECT file_path, scanned_at FROM payslips ORDER BY file_path").all() as { scanned_at: string }[];

    await writeSlip("b.pdf", "2026-02", "3.500,00");
    utimesSync(join(folder, "b.pdf"), new Date(), new Date(Date.now() + 5000));
    rmSync(join(folder, "a.pdf"));
    await new Promise((r) => setTimeout(r, 5));
    await scanPayslips();

    const view = await getIncomeView();
    expect(view.counts.ok).toBe(1);
    expect(view.latest[0]?.gross.toDecimalString()).toBe("3700.00");
    expect(before).toHaveLength(2);
  });

  it("rejects folders that don't exist or aren't folders", async () => {
    await expect(setPayslipFolder(join(folder, "missing"))).rejects.toMatchObject({ code: "not_found" });
    writeFileSync(join(folder, "file.pdf"), "x");
    await expect(setPayslipFolder(join(folder, "file.pdf"))).rejects.toMatchObject({ code: "not_directory" });
    await expect(setPayslipFolder("relative/path")).rejects.toBeInstanceOf(PayslipFolderError);
  });

  it("uses the default folder until one is set, and stays off once switched off", async () => {
    await writeSlip("a.pdf", "2026-01");
    process.env["SOLVENT_PAYSLIP_FOLDER"] = folder;

    expect(await getPayslipFolderSetting()).toMatchObject({ folder, disabled: false, defaultFolder: folder });
    let view = await getIncomeView();
    expect(view.folder).toBe(folder);
    expect(view.counts.ok).toBe(1);

    await clearPayslipFolder();
    view = await getIncomeView();
    expect(view.folder).toBeUndefined();
    expect(view.counts.ok).toBe(0);
    expect(await getPayslipFolderSetting()).toMatchObject({ disabled: true, defaultFolder: folder });
    expect((await getPayslipFolderSetting()).folder).toBeUndefined();
  });

  it("creates a monthly salary from the estimate, then updates an existing one", async () => {
    await writeSlip("2026/03.pdf", "2026-03");
    await setPayslipFolder(folder);

    await applySalaryEstimate();
    const repo = createSqliteIncomeRepository(await getDb());
    let incomes = await repo.list();
    expect(incomes).toHaveLength(1);
    expect(incomes[0]).toMatchObject({ accountId: "main", category: "salary", frequency: "monthly" });
    expect(incomes[0]?.amount.toDecimalString()).toBe("2270.00");
    expect(incomes[0]?.startDate.toString()).toBe("2026-04-01");

    await repo.save(parseIncome({ id: "old", accountId: "main", amount: { minorUnits: "100000", currency: "EUR" }, frequency: "monthly", startDate: "2020-01-01", category: "salary" }));
    await applySalaryEstimate("old");
    incomes = await repo.list();
    const updated = incomes.find((i) => i.id === "old");
    expect(updated?.amount.toDecimalString()).toBe("2270.00");
    expect(updated?.startDate.toString()).toBe("2020-01-01");
  });

  it("serves a payslip's original PDF from the folder by its id, only while it's unchanged", async () => {
    await writeSlip("2026/03 - Março.pdf", "2026-03");
    await setPayslipFolder(folder);
    const [slip] = (await getIncomeView()).payslips;
    expect(slip?.fileId).toMatch(/^[0-9a-f]{64}$/);

    const file = await readPayslipFile(slip!.fileId);
    expect(file?.fileName).toBe("03 - Março.pdf");
    expect(Buffer.from(file!.bytes.slice(0, 5)).toString()).toBe("%PDF-");

    expect(await readPayslipFile("../../etc/passwd")).toBeUndefined();
    expect(await readPayslipFile("0".repeat(64))).toBeUndefined();

    await writeSlip("2026/03 - Março.pdf", "2026-03", "9.999,00");
    expect(await readPayslipFile(slip!.fileId)).toBeUndefined();
  });

  it("keeps copies of the PDFs in the database when asked, and serves them while the folder is away", async () => {
    await writeSlip("2026/01.pdf", "2026-01");
    await writeSlip("2026/02.pdf", "2026-02");
    writeFileSync(join(folder, "other.pdf"), await makePayslipPdf([["Annual statement"]]));
    await setPayslipFolder(folder);
    expect((await getPayslipFolderSetting()).storage).toBe("reference");
    expect((await getPayslipFolderSetting()).storedFiles.count).toBe(0);

    await setPayslipStorage("database");
    const setting = await getPayslipFolderSetting();
    expect(setting.storage).toBe("database");
    expect(setting.storedFiles.count).toBe(2);
    expect(setting.storedFiles.bytes).toBeGreaterThan(0);

    const ids = (await getIncomeView()).payslips.map((p) => p.fileId);
    const away = `${folder}-away`;
    renameSync(folder, away);
    try {
      const file = await readPayslipFile(ids[0]!);
      expect(file?.fileName).toBe("01.pdf");
      expect(Buffer.from(file!.bytes.slice(0, 5)).toString()).toBe("%PDF-");

      await setPayslipStorage("reference");
      expect((await getPayslipFolderSetting()).storedFiles.count).toBe(0);
      expect(await readPayslipFile(ids[0]!)).toBeUndefined();
    } finally {
      renameSync(away, folder);
    }

    await setPayslipStorage("database");
    rmSync(join(folder, "2026/02.pdf"));
    await scanPayslips();
    expect((await getPayslipFolderSetting()).storedFiles.count).toBe(1);
  });

  it("leaves an excluded payslip out of the history across rescans, and puts it back", async () => {
    await writeSlip("2011/12.pdf", "2011-12", "9.000,00");
    await writeSlip("2026/01.pdf", "2026-01");
    await setPayslipFolder(folder);
    await setPayslipStorage("database");
    const bonus = (await getIncomeView()).payslips.find((p) => p.period === "2011-12")!;

    await excludePayslip(bonus.fileId);
    await scanPayslips();
    let view = await getIncomeView();
    expect(view.history?.years.map((y) => y.year)).toEqual([2026]);
    expect(view.counts.ok).toBe(1);
    expect(view.excluded).toEqual([{ filePath: "2011/12.pdf", fileId: bonus.fileId, period: "2011-12" }]);
    expect((await getPayslipFolderSetting()).storedFiles.count).toBe(1);

    await includePayslip(bonus.fileId);
    view = await getIncomeView();
    expect(view.history?.years.map((y) => y.year)).toEqual([2011, 2026]);
    expect(view.excluded).toEqual([]);
    expect((await getPayslipFolderSetting()).storedFiles.count).toBe(2);
    await expect(excludePayslip("../x")).rejects.toThrow();
  });

  it("imports the Social Security career statement and fills the years without payslips", async () => {
    await writeSlip("2026/01.pdf", "2026-01");
    await setPayslipFolder(folder);
    const statement = await makePayslipPdf([
      ["Extrato anual da carreira contributiva na Segurança Social"],
      ["Nome:", "Example Person"],
      ["Ano", "Dias", "Valor total €"],
      ["2026", "30", "3 200,00€"],
      ["2010", "360", "12 000,00€"],
    ]);

    expect(await importCareerStatement(statement)).toBe(2);
    const view = await getIncomeView();
    expect(view.declared.map((d) => d.year)).toEqual([2010, 2026]);
    const [y2010, y2026] = view.summary.years;
    expect(y2010).toMatchObject({ year: 2010, source: "declared", netEstimated: true });
    expect(y2010?.averageMonthlyGross.toDecimalString()).toBe("1000.00");
    expect(y2026).toMatchObject({ year: 2026, source: "payslips" });
    expect(JSON.stringify(await (await getDb()).prepare("SELECT * FROM declared_career_years").all())).not.toContain("Example Person");

    await expect(importCareerStatement(await makePayslipPdf([["Something else"]]))).rejects.toMatchObject({ code: "not_a_statement" });
    await expect(importCareerStatement(new TextEncoder().encode("not a pdf"))).rejects.toMatchObject({ code: "unreadable" });
    expect((await getIncomeView()).declared).toHaveLength(2);

    await clearCareerStatement();
    expect((await getIncomeView()).summary.years.map((y) => y.year)).toEqual([2026]);
  });

  it("imports yearly IRS figures and uses them for years with few payslips", async () => {
    await writeSlip("2026/01.pdf", "2026-01");
    await setPayslipFolder(folder);
    const file = JSON.stringify([
      { year: 2026, gross: "40000.00", withheld: "9000.00", socialSecurity: "4400.00", householdResult: "-120.50", joint: true },
      { year: 2024, gross: "36000", withheld: "8000", socialSecurity: "3960", householdResult: "900" },
    ]);
    expect(await importTaxYears(file)).toBe(2);
    let view = await getIncomeView();
    expect(view.taxYears.map((t) => t.year)).toEqual([2024, 2026]);
    const [y2024, y2026] = view.summary.years;
    expect(y2024).toMatchObject({ year: 2024, source: "tax", netEstimated: false });
    expect(y2024?.annualizedNet?.toDecimalString()).toBe("24040.00");
    expect(y2026).toMatchObject({ year: 2026, source: "tax" });
    expect(view.taxYears[1]?.householdResult?.toDecimalString()).toBe("-120.50");

    await expect(importTaxYears("not json")).rejects.toThrow();
    await expect(importTaxYears(JSON.stringify([{ year: 2024, gross: "abc", withheld: "1", socialSecurity: "1" }]))).rejects.toThrow();
    await clearTaxYears();
    view = await getIncomeView();
    expect(view.taxYears).toEqual([]);
  });

  it("puts the yearly bonus and the expected IRS settlement in the plan", async () => {
    for (let m = 1; m <= 8; m++) await writeSlip(`2026/${String(m).padStart(2, "0")}.pdf`, `2026-${String(m).padStart(2, "0")}`, m === 4 ? "9.000,00" : undefined);
    await setPayslipFolder(folder);
    await importTaxYears(JSON.stringify([{ year: 2025, gross: "40000", withheld: "9000", socialSecurity: "4400", householdResult: "-1500.25", joint: true }]));
    const view = await getIncomeView();
    expect(view.extraPay?.months).toEqual([expect.objectContaining({ month: 4, recurring: false })]);
    expect(view.extraPay?.months[0]?.latest.toDecimalString()).toBe("6000.00");
    expect(view.taxSettlement).toMatchObject({ basedOn: 2025, month: 8 });

    await applyExtraPay(4);
    const incomes = await createSqliteIncomeRepository(await getDb()).list();
    const bonus = incomes.find((i) => i.category === "bonus");
    expect(bonus).toMatchObject({ frequency: "annual", accountId: "main" });
    expect(bonus?.amount.toDecimalString()).toBe("6000.00");
    expect(bonus?.startDate.month).toBe(4);

    // The user's own yearly tax expense (e.g. property tax) is never touched.
    const expenseRepo = createSqliteExpenseRepository(await getDb());
    await expenseRepo.save(
      parseExpense({ id: "imi", accountId: "main", amount: { minorUnits: "40000", currency: "EUR" }, frequency: "annual", startDate: "2026-05-01", category: "government" }),
    );
    await applyTaxSettlement();
    await applyTaxSettlement();
    const expenses = (await expenseRepo.list()).filter((e) => e.category === "government");
    expect(expenses).toHaveLength(2);
    expect(expenses.find((e) => e.id === "imi")?.amount.toDecimalString()).toBe("400.00");
    const settlement = expenses.find((e) => e.id !== "imi");
    expect(settlement?.amount.toDecimalString()).toBe("1500.25");
    expect(settlement?.startDate.month).toBe(8);
    expect((await getIncomeView()).taxItem?.item.id).toBe(settlement?.id);

    // A refund next year replaces this page's own expense with an income.
    await importTaxYears(JSON.stringify([{ year: 2026, gross: "40000", withheld: "9000", socialSecurity: "4400", householdResult: "800" }]));
    await applyTaxSettlement();
    expect((await expenseRepo.list()).map((e) => e.id)).toEqual(["imi"]);
    const refund = (await createSqliteIncomeRepository(await getDb()).list()).find((i) => i.category === "government");
    expect(refund?.amount.toDecimalString()).toBe("800.00");
    expect(refund?.startDate.month).toBe(7);

    // A one-off extra in another month never overwrites the April bonus.
    await expect(applyExtraPay(5, bonus!.id)).rejects.toThrow();
  });
});
