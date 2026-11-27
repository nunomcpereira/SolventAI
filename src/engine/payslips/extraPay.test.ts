import { describe, expect, it } from "vitest";
import { Money } from "../money/money.js";
import { buildIncomeHistory, type PayslipFiguresInput } from "./incomeHistory.js";
import { detectExtraPay, expectedTaxSettlement, nextOccurrence } from "./extraPay.js";

const eur = (v: string) => Money.fromDecimalString(v, "EUR");
const slip = (period: string, net: string): PayslipFiguresInput => {
  const n = eur(net);
  const z = eur("0");
  return { period, gross: n, deductions: z, irs: z, socialSecurity: z, pension: z, mealCard: z, netTotal: n, netBank: n };
};
const year = (y: number, april: string) =>
  Array.from({ length: 12 }, (_, i) => slip(`${y}-${String(i + 1).padStart(2, "0")}`, i === 3 ? april : i === 10 ? "3300" : "3000"));

describe("detectExtraPay", () => {
  it("finds a bonus paid in the same month every year, and ignores small changes", () => {
    const extra = detectExtraPay(buildIncomeHistory([...year(2025, "12000"), ...year(2026, "15000")]))!;
    expect(extra.typicalMonth.toDecimalString()).toBe("3000.00");
    expect(extra.months).toHaveLength(1);
    expect(extra.months[0]).toMatchObject({ month: 4, latestPeriod: "2026-04", recurring: true });
    expect(extra.months[0]!.latest.toDecimalString()).toBe("12000.00");
  });

  it("needs a few months of payslips", () => {
    expect(detectExtraPay(buildIncomeHistory([slip("2026-01", "3000")]))).toBeUndefined();
  });
});

describe("expectedTaxSettlement", () => {
  const tax = (y: number, result: string) => ({ year: y, gross: eur("1"), withheld: eur("0"), socialSecurity: eur("0"), householdResult: eur(result) });
  it("takes the latest result: a payment in August, a refund in July", () => {
    expect(expectedTaxSettlement([tax(2024, "2000"), tax(2025, "-4000")])).toMatchObject({ basedOn: 2025, month: 8 });
    expect(expectedTaxSettlement([tax(2025, "300")])).toMatchObject({ month: 7 });
    expect(expectedTaxSettlement([])).toBeUndefined();
  });
});

it("nextOccurrence is the next time that month comes round", () => {
  expect(nextOccurrence(4, "2026-11-27")).toBe("2027-04-01");
  expect(nextOccurrence(12, "2026-11-27")).toBe("2026-12-01");
});
