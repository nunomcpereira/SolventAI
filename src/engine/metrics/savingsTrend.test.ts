import { describe, expect, it } from "vitest";
import { IsoDate } from "../dates/isoDate.js";
import { Money } from "../money/money.js";
import { computeSavingsTrend } from "./savingsTrend.js";

const m = (s: string) => Money.fromDecimalString(s, "EUR");
const d = (s: string) => IsoDate.fromString(s);

describe("computeSavingsTrend", () => {
  it("needs at least two checkpoints on distinct dates", () => {
    expect(computeSavingsTrend("EUR", [])).toBeUndefined();
    expect(computeSavingsTrend("EUR", [{ date: d("2026-01-01"), balance: m("100.00") }])).toBeUndefined();
    expect(
      computeSavingsTrend("EUR", [
        { date: d("2026-01-01"), balance: m("100.00") },
        { date: d("2026-01-01"), balance: m("200.00") },
      ]),
    ).toBeUndefined();
  });

  it("fits a line through the balances and extrapolates from the latest checkpoint", () => {
    // Points at day 0, 10 and 30: least-squares slope = 11 333.33 / 466.67 ≈ 24.286/day.
    const trend = computeSavingsTrend("EUR", [
      { date: d("2026-01-31"), balance: m("1700.00") },
      { date: d("2026-01-01"), balance: m("1000.00") },
      { date: d("2026-01-11"), balance: m("1100.00") },
    ])!;
    expect(trend.anchor.date.toString()).toBe("2026-01-31");
    expect(Number(trend.valueAt(d("2026-02-10")).toDecimalString())).toBeCloseTo(1942.86, 1);
    expect(Number(trend.averageMonthlySavings.toDecimalString())).toBeCloseTo(739.2, 0);
  });

  it("doesn't let a jump over a short interval dominate", () => {
    // Steady +3000/month, plus +900 the day after the last regular checkpoint.
    const trend = computeSavingsTrend("EUR", [
      { date: d("2026-01-01"), balance: m("10000.00") },
      { date: d("2026-02-01"), balance: m("13000.00") },
      { date: d("2026-03-01"), balance: m("16000.00") },
      { date: d("2026-03-02"), balance: m("16900.00") },
    ])!;
    expect(Number(trend.averageMonthlySavings.toDecimalString())).toBeLessThan(4000);
  });

  it("projects a declining line when balances drop", () => {
    const trend = computeSavingsTrend("EUR", [
      { date: d("2026-01-01"), balance: m("1000.00") },
      { date: d("2026-01-11"), balance: m("900.00") },
    ])!;
    expect(trend.valueAt(d("2026-01-21")).toDecimalString()).toBe("800.00");
  });
});
