import { describe, expect, it } from "vitest";
import { Money } from "../money/money.js";
import { buildIncomeHistory, type PayslipFiguresInput } from "./incomeHistory.js";
import { CareerStatementParseError, parseCareerStatement, summarizeYears, type DeclaredYear } from "./declaredCareer.js";

const eur = (v: string) => Money.fromDecimalString(v, "EUR");

function slip(period: string, gross: string, net: string): PayslipFiguresInput {
  const g = eur(gross);
  const n = eur(net);
  const z = eur("0");
  return { period, gross: g, deductions: g.sub(n), irs: g.sub(n), socialSecurity: z, pension: z, mealCard: z, netTotal: n, netBank: n };
}

const months = (year: number, from: number, to: number, gross: string, net: string) =>
  Array.from({ length: to - from + 1 }, (_, i) => slip(`${year}-${String(from + i).padStart(2, "0")}`, gross, net));

const declared = (year: number, days: number, gross: string): DeclaredYear => ({ year, days, gross: eur(gross) });

describe("parseCareerStatement", () => {
  it("reads the year rows of the statement and nothing else", () => {
    const rows = [
      ["Extrato anual da carreira contributiva na Segurança Social"],
      ["Nome:", "Example Person"],
      ["Ano", "Dias", "Valor total €"],
      ["2021", "360", "12 345,67€"],
      ["2020", "360,5", "1 000,00€"],
      ["2019", "55", "793,15€"],
    ];
    expect(parseCareerStatement(rows).map((y) => [y.year, y.days, y.gross.toDecimalString()])).toEqual([
      [2019, 55, "793.15"],
      [2020, 360.5, "1000.00"],
      [2021, 360, "12345.67"],
    ]);
  });

  it("rejects other documents", () => {
    expect(() => parseCareerStatement([["Recibo de vencimento"]])).toThrow(CareerStatementParseError);
    expect(() => parseCareerStatement([["Extrato anual da carreira contributiva"]])).toThrow(/No years/);
  });
});

describe("summarizeYears", () => {
  it("fills years without payslips, or with only a few, from the statement, estimating net", () => {
    const history = buildIncomeHistory([...months(2022, 1, 12, "2000", "1500"), ...months(2023, 1, 3, "2400", "1680"), ...months(2024, 1, 6, "2500", "1800")]);
    const s = summarizeYears(history, [
      declared(2020, 330, "11000"),
      declared(2022, 360, "28000"),
      declared(2023, 360, "28800"),
      declared(2024, 360, "26000"),
    ]);

    const [y2020, y2022, y2023] = s.years;
    // No payslips: gross from the statement (11 months), net with the nearest full year's 75%.
    expect(y2020).toMatchObject({ source: "declared", monthsCovered: 11, netEstimated: true });
    expect(y2020?.averageMonthlyGross.toDecimalString()).toBe("1000.00");
    expect(y2020?.averageMonthlyNet?.toDecimalString()).toBe("750.00");
    // The statement holds the whole year: its total, not the monthly average × 12.
    expect(y2020?.annualizedNet?.toDecimalString()).toBe("8250.00");
    // A full year of payslips wins over the statement.
    expect(y2022).toMatchObject({ source: "payslips", netEstimated: false });
    expect(y2022?.averageMonthlyGross.toDecimalString()).toBe("2000.00");
    // Three payslips: the statement, net with the nearest full year's 75%.
    expect(y2023).toMatchObject({ source: "declared", payslipMonths: 3, monthsCovered: 12 });
    expect(y2023?.averageMonthlyNet?.toDecimalString()).toBe("1800.00");
    expect(y2023?.grossGrowth).toBeCloseTo(0.2, 5);
    // Six payslips are enough: their average × 12.
    expect(s.years[3]).toMatchObject({ source: "payslips", monthsCovered: 6 });
    expect(s.years[3]?.annualizedNet?.toDecimalString()).toBe("21600.00");
    expect(s.totalAnnualizedNet.toDecimalString()).toBe("69450.00");
  });

  it("doesn't take the net/gross ratio from a lone bonus payslip", () => {
    const history = buildIncomeHistory([slip("2011-12", "9000", "8500"), ...months(2012, 1, 12, "1000", "800")]);
    const s = summarizeYears(history, [declared(2011, 360, "12000")]);
    expect(s.years[0]?.averageMonthlyNet?.toDecimalString()).toBe("800.00");
  });

  it("uses the tax return for years with few payslips: exact gross and net, ahead of the statement", () => {
    const history = buildIncomeHistory([...months(2019, 1, 12, "4000", "2800"), ...months(2020, 10, 12, "4200", "2900")]);
    const tax = { year: 2020, gross: eur("50000"), withheld: eur("12000"), socialSecurity: eur("5500"), householdResult: eur("1500"), joint: true };
    const s = summarizeYears(history, [declared(2020, 360, "51000")], "EUR", [tax, { ...tax, year: 2019 }]);
    const [y2019, y2020] = s.years;
    expect(y2019).toMatchObject({ source: "payslips" });
    expect(y2019?.tax?.year).toBe(2019);
    expect(y2020).toMatchObject({ source: "tax", netEstimated: false, monthsCovered: 12, payslipMonths: 3 });
    expect(y2020?.annualizedNet?.toDecimalString()).toBe("32500.00");
    expect(y2020?.effectiveIrsRate).toBeCloseTo(0.24, 5);
  });

  it("caps overlapping jobs at a full year and leaves net out without any payslips", () => {
    const s = summarizeYears(undefined, [declared(2017, 400, "36000")]);
    expect(s.years[0]?.averageMonthlyGross.toDecimalString()).toBe("3000.00");
    expect(s.years[0]?.averageMonthlyNet).toBeUndefined();
    expect(s.totalAnnualizedNet.isZero()).toBe(true);
  });
});
