import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env["SOLVENT_DB_PATH"] = ":memory:";
  process.env["SOLVENT_PAYSLIP_FOLDER"] = "";
});
vi.mock("server-only", () => ({}));
vi.mock("./seed.js", () => ({ ensureSeeded: async () => {} }));
// A locked PDF: readable only with the right password (pdf-lib can't write encrypted PDFs).
vi.mock("../payslips/extractRows.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../payslips/extractRows.js")>();
  const { sendysRows } = await import("../../../fixtures/payslips/makePayslipPdf.js");
  return {
    ...real,
    extractPdfRows: async (_data: Uint8Array, password?: string) => {
      if (password !== "fictional-secret") throw new real.PdfPasswordError();
      return sendysRows("2026-01");
    },
  };
});

import { getDb } from "./db.js";
import { getIncomeView, hasPayslipPassword, setPayslipFolder, setPayslipPassword } from "./payslipService.js";

let folder: string;

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "payslips-locked-"));
  mkdirSync(join(folder, "2026"));
  writeFileSync(join(folder, "2026/01 - Janeiro.pdf"), "%PDF-1.4 locked");
  const db = await getDb();
  for (const table of ["payslips", "payslip_folder", "preferences"]) db.exec(`DELETE FROM ${table}`);
});

afterEach(() => rmSync(folder, { recursive: true, force: true }));

describe("locked payslips", () => {
  it("reads a locked payslip once its password is saved, and forgets it when removed", async () => {
    await setPayslipFolder(folder);
    let view = await getIncomeView();
    expect(view.problems).toEqual([expect.objectContaining({ status: "unreadable", detail: "password" })]);
    expect(await hasPayslipPassword()).toBe(false);

    await setPayslipPassword("  fictional-secret ");
    expect(await hasPayslipPassword()).toBe(true);
    view = await getIncomeView();
    expect(view.problems).toEqual([]);
    expect(view.counts.ok).toBe(1);

    await setPayslipPassword("");
    expect(await hasPayslipPassword()).toBe(false);
  });
});
