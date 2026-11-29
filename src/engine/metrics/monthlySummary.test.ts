import { describe, expect, it } from "vitest";
import { summarizeMonth, type MonthFlows } from "./monthlySummary.js";

const flow = (month: string, income: number, spending: Record<string, number>, loans = 500, saved = 0): MonthFlows => ({ month, income, spending, loans, saved });

const flows = [
  flow("2026-07", 6000, { food: 400, utilities: 150 }),
  flow("2026-08", 6000, { food: 500, utilities: 150 }),
  flow("2026-09", 6500, { food: 300, utilities: 150, travel: 900 }, 500, 1000),
];

describe("summarizeMonth", () => {
  it("adds up the month and its savings rate", () => {
    const s = summarizeMonth(flows, "2026-09", { plannedSpending: 600 })!;
    expect(s).toMatchObject({ income: 6500, spending: 1350, loans: 500, saved: 1000, net: 4650, plannedSpending: 600 });
    expect(s.savingsRate).toBeCloseTo(4650 / 6500, 6);
  });

  it("compares with the months before and ranks the biggest category changes", () => {
    const s = summarizeMonth(flows, "2026-09")!;
    expect(s.usual).toEqual({ months: 2, income: 6000, spending: 600, net: 4900 });
    expect(s.topChanges.map((c) => [c.category, c.change])).toEqual([
      ["travel", 900],
      ["food", -150],
    ]);
  });

  it("has nothing to compare for the first month, and nothing for an unknown one", () => {
    const s = summarizeMonth(flows, "2026-07")!;
    expect(s.usual).toBeUndefined();
    expect(s.topChanges).toEqual([]);
    expect(summarizeMonth(flows, "2025-01")).toBeUndefined();
  });
});
