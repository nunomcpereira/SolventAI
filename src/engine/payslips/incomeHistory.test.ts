import { describe, expect, it } from "vitest";
import { Money } from "../money/money.js";
import { buildIncomeHistory, estimateMonthlySalary, type PayslipFiguresInput } from "./incomeHistory.js";

const eur = (v: string) => Money.fromDecimalString(v, "EUR");

function slip(period: string, gross: string, net: string, irs = "0", card = "0"): PayslipFiguresInput {
  const g = eur(gross);
  const n = eur(net);
  return {
    period,
    gross: g,
    deductions: g.sub(n),
    irs: eur(irs),
    socialSecurity: eur("0"),
    pension: eur("0"),
    mealCard: eur(card),
    netTotal: n,
    netBank: n.sub(eur(card)),
  };
}

describe("buildIncomeHistory", () => {
  it("sums payslips per month and per year, with averages, IRS rate and growth", () => {
    const slips: PayslipFiguresInput[] = [];
    for (let m = 1; m <= 12; m++) slips.push(slip(`2024-${String(m).padStart(2, "0")}`, "1000", "800", "100"));
    for (let m = 1; m <= 12; m++) slips.push(slip(`2025-${String(m).padStart(2, "0")}`, "1100", "880", "110"));
    slips.push(slip("2025-06", "500", "400", "50")); // a bonus on its own payslip
    const h = buildIncomeHistory(slips);
    expect(h.months).toHaveLength(24);
    expect(h.months.find((m) => m.period === "2025-06")).toMatchObject({ payslipCount: 2 });
    expect(h.months.find((m) => m.period === "2025-06")?.gross.toDecimalString()).toBe("1600.00");
    const [y2024, y2025] = h.years;
    expect(y2024).toMatchObject({ year: 2024, monthCount: 12, effectiveIrsRate: 0.1 });
    expect(y2024?.grossGrowth).toBeUndefined();
    expect(y2025?.gross.toDecimalString()).toBe("13700.00");
    expect(y2025?.averageMonthlyGross.toDecimalString()).toBe("1141.66");
    expect(y2025?.grossGrowth).toBeCloseTo(0.14166, 4);
  });

  it("annualizes each year from its monthly average, so missing months don't undercount it", () => {
    const h = buildIncomeHistory([
      slip("2023-11", "900", "700"),
      slip("2023-12", "900", "900"),
      ...Array.from({ length: 12 }, (_, i) => slip(`2024-${String(i + 1).padStart(2, "0")}`, "1000", "800")),
    ]);
    expect(h.years[0]?.annualizedNet.toDecimalString()).toBe("9600.00");
    expect(h.years[1]?.annualizedNet.toDecimalString()).toBe("9600.00");
    expect(h.totalAnnualizedNet.toDecimalString()).toBe("19200.00");
  });

  it("leaves growth out when either year is mostly missing", () => {
    const h = buildIncomeHistory([slip("2023-12", "900", "700"), ...Array.from({ length: 12 }, (_, i) => slip(`2024-${String(i + 1).padStart(2, "0")}`, "1000", "800"))]);
    expect(h.years[1]?.grossGrowth).toBeUndefined();
  });
});

describe("estimateMonthlySalary", () => {
  it("takes the median of the latest three months, so one bonus month doesn't move it", () => {
    const h = buildIncomeHistory([
      slip("2026-01", "3000", "2000", "0", "100"),
      slip("2026-02", "9000", "6000", "0", "100"),
      slip("2026-03", "3000", "2010", "0", "100"),
      slip("2026-04", "3000", "2020", "0", "100"),
    ]);
    const e = estimateMonthlySalary(h);
    expect(e?.basis).toEqual(["2026-02", "2026-03", "2026-04"]);
    expect(e?.netBank.toDecimalString()).toBe("1920.00");
    expect(e?.mealCard.toDecimalString()).toBe("100.00");
  });

  it("is undefined without payslips", () => {
    expect(estimateMonthlySalary(buildIncomeHistory([]))).toBeUndefined();
  });
});
