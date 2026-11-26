import { describe, expect, it } from "vitest";
import { IsoDate } from "../dates/isoDate.js";
import { Money } from "../money/money.js";
import { compareActualToPlan } from "./actualVsPlan.js";

const eur = (v: string) => Money.fromDecimalString(v, "EUR");
const d = (s: string) => IsoDate.fromString(s);
const mv = (date: string, amount: string, category: string) => ({ date: d(date), amount: eur(amount), category });

describe("compareActualToPlan", () => {
  const result = compareActualToPlan({
    currency: "EUR",
    historyStart: d("2026-07-10"),
    asOf: d("2026-11-14"),
    plan: [
      { category: "food", monthly: eur("300") },
      { category: "utilities", monthly: eur("50") },
      { category: "utilities", monthly: eur("10") },
    ],
    movements: [
      mv("2026-07-20", "999", "food"), // July is incomplete (history starts on the 10th): ignored
      mv("2026-08-03", "250", "food"),
      mv("2026-09-03", "350", "food"),
      mv("2026-10-03", "450", "food"),
      mv("2026-10-05", "60", "utilities"),
      mv("2026-10-20", "120", "transport"), // unplanned
      mv("2026-11-02", "40", "food"), // running month
    ],
  });

  it("lists complete months, then the running month", () => {
    expect(result.months.map((m) => [m.month, m.complete])).toEqual([
      ["2026-08", true],
      ["2026-09", true],
      ["2026-10", true],
      ["2026-11", false],
    ]);
    expect(result.completeMonthCount).toBe(3);
    expect(result.months[2]!.total.toDecimalString()).toBe("630.00");
    expect(result.months[3]!.byCategory["food"]?.toDecimalString()).toBe("40.00");
  });

  it("averages complete months per category against the plan", () => {
    const food = result.categories.find((c) => c.category === "food")!;
    expect(food.averageActual.toDecimalString()).toBe("350.00");
    expect(food.deviation.toDecimalString()).toBe("50.00");
    expect(food.deviationShare).toBeCloseTo(50 / 300);
    const utilities = result.categories.find((c) => c.category === "utilities")!;
    expect(utilities.plan.toDecimalString()).toBe("60.00");
    expect(utilities.averageActual.toDecimalString()).toBe("20.00");
    const transport = result.categories.find((c) => c.category === "transport")!;
    expect(transport.plan.isZero()).toBe(true);
    expect(transport.deviationShare).toBeUndefined();
  });

  it("totals", () => {
    expect(result.planTotal.toDecimalString()).toBe("360.00");
    expect(result.averageActualTotal.toDecimalString()).toBe(((250 + 350 + 630) / 3).toFixed(2));
    expect(result.categories[0]!.category).toBe("food");
  });

  it("caps at maxMonths and handles a history ending on a month end", () => {
    const r = compareActualToPlan({ currency: "EUR", historyStart: d("2024-01-01"), asOf: d("2026-10-31"), plan: [], movements: [], maxMonths: 12 });
    expect(r.months).toHaveLength(12);
    expect(r.months[0]!.month).toBe("2025-11");
    expect(r.months.every((m) => m.complete)).toBe(true);
  });
});
