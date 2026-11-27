import { describe, expect, it } from "vitest";
import { compareLumpSum, runDebts, type DebtLine } from "./annualLumpSum.js";

const loan = (over: Partial<DebtLine> = {}): DebtLine => ({ id: "a", name: "A", balance: 12000, monthlyPayment: 1000, annualRate: 0, ...over });

describe("runDebts", () => {
  it("pays a loan off at its instalment", () => {
    expect(runDebts([loan()], 1)).toMatchObject({ months: 12, totalInterest: 0 });
  });

  it("never ends when the instalment doesn't cover interest", () => {
    expect(runDebts([loan({ annualRate: 0.12, monthlyPayment: 100 })], 1).months).toBeUndefined();
  });

  it("puts the lump sum on the highest-rate loan first, net of the fee", () => {
    const r = runDebts([loan({ id: "low", annualRate: 0.01 }), loan({ id: "high", annualRate: 0.05, penaltyRate: 0.005 })], 1, { amount: 5025, month: 1 });
    expect(r.totalFees).toBeCloseTo(25, 6);
    const high = r.loans.find((l) => l.id === "high")!;
    const low = r.loans.find((l) => l.id === "low")!;
    expect(high.months!).toBeLessThan(low.months!);
  });
});

describe("compareLumpSum", () => {
  it("shows the months and interest a yearly lump sum saves", () => {
    const c = compareLumpSum([loan({ balance: 200000, monthlyPayment: 900, annualRate: 0.035 })], 1, { amount: 15000, month: 4 });
    expect(c.baseline.months).toBeGreaterThan(300);
    expect(c.withLumpSum.months).toBeLessThan(120);
    expect(c.monthsSaved).toBeGreaterThan(200);
    expect(c.interestSaved).toBeGreaterThan(50000);
  });
});
