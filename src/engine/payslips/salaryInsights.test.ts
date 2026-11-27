import { describe, expect, it } from "vitest";
import { Money } from "../money/money.js";
import { type YearSummary } from "./declaredCareer.js";
import { buildSalaryInsights, monthsToRepay, yearsToTarget } from "./salaryInsights.js";

const eur = (v: number) => Money.fromDecimalString((Math.round(v * 100) / 100).toFixed(2), "EUR");

function year(y: number, monthlyNet: number, opts: Partial<YearSummary> = {}): YearSummary {
  return {
    year: y,
    source: "payslips",
    payslipMonths: 12,
    monthsCovered: 12,
    averageMonthlyGross: eur(monthlyNet * 1.4),
    averageMonthlyNet: eur(monthlyNet),
    annualizedNet: eur(monthlyNet * 12),
    netEstimated: false,
    ...opts,
  };
}

describe("buildSalaryInsights", () => {
  const years = [year(2012, 1000), year(2013, 1100), year(2014, 1050), year(2015, 1500, { monthsCovered: 10, payslipMonths: 10 })];

  it("projects the current year from what was paid so far plus regular months", () => {
    const i = buildSalaryInsights({ years, currentYear: 2015, currentYearActual: { net: eur(16000), months: 10 }, baseMonthlyNet: eur(1400) })!;
    expect(i.current).toMatchObject({ year: 2015, annualNet: 18800, actualMonths: 10, projected: true });
    expect(i.total).toEqual({ net: 12000 + 13200 + 12600 + 18800, fromYear: 2012, toYear: 2015 });
  });

  it("compares with the minimum and average wage and inflation", () => {
    const i = buildSalaryInsights({ years, currentYear: 2016 })!;
    const y2013 = i.years.find((y) => y.year === 2013)!;
    expect(y2013.multipleOfMinWage).toBeCloseTo(1100 / (485 * 0.89), 5);
    expect(y2013.multipleOfAvgWage).toBeCloseTo(1100 / (1020 * 0.76), 5);
    expect(y2013.nominalGrowth).toBeCloseTo(0.1, 5);
    expect(y2013.realGrowth).toBeCloseTo(1.1 / 1.0027 - 1, 5);
    expect(i.growth).toMatchObject({ fromYear: 2012, toYear: 2015 });
    expect(i.growth!.nominal).toBeCloseTo(0.5, 5);
    expect(i.growth!.inflation).toBeCloseTo(1.0027 * 0.9972 * 1.0049 - 1, 5);
    expect(i.itMarket!.market).toBeCloseTo(1.02 * 1.025 * 1.035, 5);
    expect(i.housing).toMatchObject({ fromYear: 2012, toYear: 2015 });
    expect(i.housing!.you[0]).toBeCloseTo((950 * 100) / 12000, 5);
  });

  it("projects raises, financial independence and paying off debt", () => {
    const i = buildSalaryInsights({
      years,
      currentYear: 2015,
      baseMonthlyNet: eur(1500),
      debt: { outstanding: eur(120000), monthlyPayment: eur(600), annualRate: 0.03 },
    })!;
    expect(i.projections[0]).toMatchObject({ year: 2016 });
    expect(i.projections[0]!.base).toBeCloseTo(18000 * 1.05, 5);
    expect(i.fire!.options.find((o) => o.savingsRate === 0.5)!.years).toBeLessThan(i.fire!.options.find((o) => o.savingsRate === 0.2)!.years!);
    expect(i.debt!.payoff.map((p) => p.monthly)).toEqual([600, 1000, 2000, 3000]);
    expect(i.debt!.payoff[0]!.years).toBeGreaterThan(i.debt!.payoff[1]!.years!);
  });

  it("sums IRS refunds and payments from the tax returns", () => {
    const tax = (y: number, result: number) => ({ year: y, gross: eur(20000), withheld: eur(4000), socialSecurity: eur(2200), householdResult: eur(result) });
    const i = buildSalaryInsights({
      years: [year(2014, 1000, { tax: tax(2014, 300) }), year(2015, 1100, { tax: tax(2015, -120) })],
      currentYear: 2016,
    })!;
    expect(i.tax).toMatchObject({ refunds: 300, payments: 120 });
    expect(i.tax!.rows[0]).toMatchObject({ year: 2014, withheldRate: 0.2, result: 300 });
  });

  it("is undefined without any net figures", () => {
    expect(buildSalaryInsights({ years: [], currentYear: 2026 })).toBeUndefined();
  });
});

describe("helpers", () => {
  it("repays a loan, or never when the payment doesn't cover interest", () => {
    expect(monthsToRepay(12000, 1000, 0)).toBe(12);
    expect(monthsToRepay(100000, 200, 0.035)).toBeUndefined();
    expect(monthsToRepay(100000, 1000, 0.035)).toBeCloseTo(118.4, 0);
  });

  it("finds when savings reach a target", () => {
    expect(yearsToTarget(1000, 12000, 0)).toBe(1);
    expect(yearsToTarget(0, 1)).toBeUndefined();
  });
});
