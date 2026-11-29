import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env["SOLVENT_DB_PATH"] = ":memory:";
});
vi.mock("server-only", () => ({}));
vi.mock("./seed.js", () => ({ ensureSeeded: async () => {} }));

import { getDb } from "./db.js";
import { importStatement, getProposals, applyProposals, dismissProposal, restoreProposal, BankImportError, deleteImport, getActualVsPlan, getActualMonthlySavings, getMonthlySummary } from "./bankImportService.js";
import { createSqliteAccountRepository, createSqliteRecurringTransferRepository, createSqliteExpenseRepository } from "../db/repositories/index.js";
import { parseAccount } from "../../domain/accounts/account.js";

const fixture = () => new Uint8Array(readFileSync(join(process.cwd(), "fixtures/bank/cgd-sample.csv")));

async function reset() {
  const db = await getDb();
  for (const table of ["bank_transactions", "bank_imports", "import_decisions", "accounts", "expenses", "incomes", "recurring_transfers", "entity_history"]) {
    db.exec(`DELETE FROM ${table}`);
  }
  const accounts = createSqliteAccountRepository(db);
  const base = { currency: "EUR", minimumReserve: { minorUnits: "0", currency: "EUR" }, active: true };
  await accounts.save(parseAccount({ ...base, id: "cgd", name: "CGD", type: "checking", initialBalance: { minorUnits: "100", currency: "EUR" }, isDefault: true }));
  await accounts.save(parseAccount({ ...base, id: "sav", name: "Poupança", type: "savings", initialBalance: { minorUnits: "0", currency: "EUR" }, isDefault: false }));
}

describe("bankImportService", () => {
  beforeEach(reset);

  it("imports a statement into the default account and sets its balance from the closing balance", async () => {
    const result = await importStatement({ fileName: "m.csv", bytes: fixture(), updateBalance: true });
    expect(result).toMatchObject({ accountId: "cgd", rowCount: 7, newRowCount: 7, balanceUpdated: true, periodEnd: "2026-03-14" });
    const account = await createSqliteAccountRepository(await getDb()).findById("cgd");
    expect(account?.initialBalance.toDecimalString()).toBe("3404.90");
  });

  it("re-importing the same file adds nothing and goes to the linked account", async () => {
    await importStatement({ fileName: "m.csv", bytes: fixture(), accountId: "cgd", updateBalance: false });
    const again = await importStatement({ fileName: "m.csv", bytes: fixture(), updateBalance: false });
    expect(again).toMatchObject({ accountId: "cgd", newRowCount: 0 });
  });

  it("leaves the balance alone when asked to", async () => {
    await importStatement({ fileName: "m.csv", bytes: fixture(), updateBalance: false });
    const account = await createSqliteAccountRepository(await getDb()).findById("cgd");
    expect(account?.initialBalance.toDecimalString()).toBe("1.00");
  });

  it("rejects files it can't read", async () => {
    await expect(importStatement({ fileName: "x.csv", bytes: new TextEncoder().encode("a;b\n1;2"), updateBalance: true })).rejects.toBeInstanceOf(BankImportError);
  });

  it("proposes, applies and remembers decisions", async () => {
    const { importId } = await importStatement({ fileName: "m.csv", bytes: fixture(), updateBalance: false });
    const view = await getProposals("cgd");
    expect(view.transactionCount).toBe(7);
    // Only 2 months of history: nothing is periodic yet, so there's nothing to propose.
    expect(view.proposals.filter((p) => p.source === "recurring")).toEqual([]);

    const applied = await applyProposals("cgd", [
      { key: "r:d:POUPPROGRAMADA", kind: "transfer", amount: "100", frequency: "monthly", category: "transfer", startDate: "2026-03-09", toAccountId: "sav" },
      { key: "r:d:Telecom", kind: "expense", amount: "39,99", frequency: "monthly", category: "utilities", startDate: "2026-02-05" },
    ]);
    expect(applied).toBe(2);
    const db = await getDb();
    const [transfer] = await createSqliteRecurringTransferRepository(db).list();
    expect(transfer).toMatchObject({ fromAccountId: "cgd", toAccountId: "sav" });
    const [expense] = await createSqliteExpenseRepository(db).list();
    expect(expense?.amount.toDecimalString()).toBe("39.99");

    await dismissProposal("cgd", "v:other");
    expect((await getProposals("cgd")).proposals.some((p) => p.key === "v:other")).toBe(false);
    await restoreProposal("cgd", "v:other");

    await deleteImport(importId);
    expect((await getProposals("cgd")).transactionCount).toBe(0);
  });

  it("compares real spending with the plan, leaving out own transfers and income", async () => {
    expect((await getActualVsPlan()).comparison).toBeUndefined();
    await importStatement({ fileName: "m.csv", bytes: fixture(), updateBalance: false });
    await applyProposals("cgd", [
      { key: "r:d:OperadoraTelecom", kind: "expense", amount: "39.99", frequency: "monthly", category: "utilities", startDate: "2026-02-05" },
    ]);
    const view = await getActualVsPlan();
    expect(view.accountNames).toEqual(["CGD"]);
    const c = view.comparison!;
    // History 2026-01-01 .. 2026-03-14: January and February complete, March running.
    expect(c.months.map((m) => [m.month, m.complete, m.total.toDecimalString()])).toEqual([
      ["2026-01", true, "0.00"],
      ["2026-02", true, "40.00"], // telecom 39.99 + 0.01 fee; the 100 savings transfer is not spending
      ["2026-03", false, "45.10"], // groceries; again no savings transfer
    ]);
    const utilities = c.categories.find((x) => x.category === "utilities")!;
    expect(utilities.plan.toDecimalString()).toBe("39.99");
    expect(utilities.averageActual.toDecimalString()).toBe("20.00"); // (0 + 39.99) / 2, rounded half-even
  });

  it("averages real monthly savings over complete months, counting money put into savings as saved", async () => {
    await importStatement({ fileName: "m.csv", bytes: fixture(), updateBalance: false });
    // The statement ends on 14 March, so January and February count. February: +2500 in,
    // −39.99 and −0.01 out; the 100 to the savings account stays saved.
    const s = await getActualMonthlySavings();
    expect(s).toMatchObject({ months: 2, from: "2026-01", to: "2026-02" });
    expect(s!.average.toDecimalString()).toBe("1825.00");
    expect(s!.averageIncome.toDecimalString()).toBe("1845.00");
    // One month back there's only January: not a full window to compare with.
    expect(s!.previous).toBeUndefined();
    // With a 1-month window, February (2460) vs. January (1190).
    const one = await getActualMonthlySavings(1);
    expect(one).toMatchObject({ from: "2026-02", to: "2026-02" });
    expect(one!.previous?.average.toDecimalString()).toBe("1190.00");
    expect(one!.previous?.to).toBe("2026-01");
  });

  it("sends a Revolut statement to the Revolut account and counts what's spent there, not the top-up", async () => {
    const db = await getDb();
    await createSqliteAccountRepository(db).save(
      parseAccount({
        id: "rev",
        name: "Revolut",
        type: "other",
        currency: "EUR",
        initialBalance: { minorUnits: "0", currency: "EUR" },
        minimumReserve: { minorUnits: "0", currency: "EUR" },
        active: true,
        isDefault: false,
      }),
    );
    const revolut = new Uint8Array(readFileSync(join(process.cwd(), "fixtures/bank/revolut-sample.csv")));
    const result = await importStatement({ fileName: "r.csv", bytes: revolut, updateBalance: true });
    expect(result).toMatchObject({ accountId: "rev", rowCount: 4, balanceUpdated: true, periodEnd: "2026-02-03" });
    await importStatement({ fileName: "m.csv", bytes: fixture(), updateBalance: false });
    // Both accounts' complete months: January (the Revolut file ends in early February).
    // CGD +1190 in; Revolut −4.50 and −41.00 spent; its 300 top-up isn't income.
    const s = await getActualMonthlySavings();
    expect(s).toMatchObject({ months: 1, from: "2026-01", to: "2026-01" });
    expect(s!.average.toDecimalString()).toBe("1144.50");
    expect(s!.averageIncome.toDecimalString()).toBe("1190.00");
  });

  it("summarises a month against the ones before", async () => {
    await importStatement({ fileName: "m.csv", bytes: fixture(), updateBalance: false });
    const view = (await getMonthlySummary())!;
    expect(view.months).toEqual(["2026-01", "2026-02"]);
    expect(view.summary).toMatchObject({ month: "2026-02", income: 2500, saved: 100, loans: 0 });
    expect(view.summary.spending).toBeCloseTo(40, 6);
    expect(view.summary.net).toBeCloseTo(2460, 6);
    expect(view.summary.usual).toMatchObject({ months: 1, income: 1190 });
    expect((await getMonthlySummary("2026-01"))!.summary.usual).toBeUndefined();
    expect((await getMonthlySummary("1999-01"))!.summary.month).toBe("2026-02");
  });
});
