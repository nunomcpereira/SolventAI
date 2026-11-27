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
  clearPayslipFolder,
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
import { createSqliteAccountRepository, createSqliteIncomeRepository } from "../db/repositories/index.js";
import { parseAccount } from "../../domain/accounts/account.js";
import { parseIncome } from "../../domain/income/income.js";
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
  for (const table of ["payslips", "payslip_exclusions", "payslip_folder", "payslip_settings", "payslip_files", "accounts", "incomes", "entity_history"]) db.exec(`DELETE FROM ${table}`);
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
        { filePath: "2026/notes.pdf", status: "unreadable", detail: "unknown_layout" },
        { filePath: "2026/broken.pdf", status: "unreadable", detail: "read_error" },
      ]),
    );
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
});
