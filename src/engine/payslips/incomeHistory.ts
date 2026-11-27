import { Money } from "../money/money.js";

/** The figures of one payslip that income history needs (see ParsedPayslip for meanings). */
export interface PayslipFiguresInput {
  /** "YYYY-MM". */
  period: string;
  gross: Money;
  deductions: Money;
  irs: Money;
  socialSecurity: Money;
  pension: Money;
  mealCard: Money;
  netTotal: Money;
  netBank: Money;
}

export interface IncomeTotals {
  gross: Money;
  deductions: Money;
  irs: Money;
  socialSecurity: Money;
  pension: Money;
  mealCard: Money;
  netTotal: Money;
  netBank: Money;
}

export interface MonthIncome extends IncomeTotals {
  period: string;
  payslipCount: number;
}

export interface YearIncome extends IncomeTotals {
  year: number;
  /** Months with at least one payslip. */
  monthCount: number;
  averageMonthlyGross: Money;
  averageMonthlyNet: Money;
  /** averageMonthlyNet × 12: the year's net as if every month had a payslip on record. */
  annualizedNet: Money;
  /** IRS withheld / gross, 0..1. */
  effectiveIrsRate: number;
  /** Change in average monthly gross vs the year before, when both have most of their payslips. */
  grossGrowth?: number;
}

export interface IncomeHistory {
  currency: string;
  months: MonthIncome[];
  years: YearIncome[];
  /** Sum of every year's annualizedNet, so years with missing payslips aren't undercounted. */
  totalAnnualizedNet: Money;
}

/** Partial years (a job change, missing payslips) make a year-on-year change meaningless. */
const MIN_MONTHS_FOR_GROWTH = 10;

const KEYS = ["gross", "deductions", "irs", "socialSecurity", "pension", "mealCard", "netTotal", "netBank"] as const;

function zeroTotals(currency: string): IncomeTotals {
  const z = Money.zero(currency);
  return { gross: z, deductions: z, irs: z, socialSecurity: z, pension: z, mealCard: z, netTotal: z, netBank: z };
}

function addTotals(a: IncomeTotals, b: IncomeTotals): IncomeTotals {
  const out = { ...a };
  for (const k of KEYS) out[k] = a[k].add(b[k]);
  return out;
}

function ratio(a: Money, b: Money): number {
  return b.isZero() ? 0 : Number(a.minorUnits) / Number(b.minorUnits);
}

/** Payslips summed per month (bonus or subsidy payslips add to their month) and per year. */
export function buildIncomeHistory(payslips: readonly PayslipFiguresInput[], currency = "EUR"): IncomeHistory {
  const byMonth = new Map<string, MonthIncome>();
  for (const p of payslips) {
    const current = byMonth.get(p.period) ?? { period: p.period, payslipCount: 0, ...zeroTotals(currency) };
    byMonth.set(p.period, { ...addTotals(current, p), period: p.period, payslipCount: current.payslipCount + 1 });
  }
  const months = [...byMonth.values()].sort((a, b) => a.period.localeCompare(b.period));

  const byYear = new Map<number, { totals: IncomeTotals; monthCount: number }>();
  for (const m of months) {
    const year = Number(m.period.slice(0, 4));
    const current = byYear.get(year) ?? { totals: zeroTotals(currency), monthCount: 0 };
    byYear.set(year, { totals: addTotals(current.totals, m), monthCount: current.monthCount + 1 });
  }
  const years: YearIncome[] = [];
  for (const [year, { totals, monthCount }] of [...byYear.entries()].sort((a, b) => a[0] - b[0])) {
    const averageMonthlyGross = Money.fromMinorUnits(totals.gross.minorUnits / BigInt(monthCount), currency);
    const averageMonthlyNet = Money.fromMinorUnits(totals.netTotal.minorUnits / BigInt(monthCount), currency);
    const previous = years.at(-1);
    years.push({
      year,
      monthCount,
      ...totals,
      averageMonthlyGross,
      averageMonthlyNet,
      annualizedNet: Money.fromMinorUnits(averageMonthlyNet.minorUnits * 12n, currency),
      effectiveIrsRate: ratio(totals.irs, totals.gross),
      ...(previous && previous.year === year - 1 && previous.monthCount >= MIN_MONTHS_FOR_GROWTH && monthCount >= MIN_MONTHS_FOR_GROWTH && !previous.averageMonthlyGross.isZero()
        ? { grossGrowth: ratio(averageMonthlyGross, previous.averageMonthlyGross) - 1 }
        : {}),
    });
  }
  const totalAnnualizedNet = years.reduce((s, y) => s.add(y.annualizedNet), Money.zero(currency));
  return { currency, months, years, totalAnnualizedNet };
}

function median(values: readonly bigint[]): bigint {
  const sorted = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2n;
}

export interface SalaryEstimate {
  /** Typical monthly amount paid to the bank. */
  netBank: Money;
  /** Typical monthly amount paid onto the meal card. */
  mealCard: Money;
  /** The months the estimate is based on, oldest first. */
  basis: string[];
}

/**
 * The typical monthly salary from the latest `lastN` months: the median, so a month with a
 * bonus or a subsidy paid in full doesn't move it.
 */
export function estimateMonthlySalary(history: IncomeHistory, lastN = 3): SalaryEstimate | undefined {
  const recent = history.months.slice(-lastN);
  if (recent.length === 0) return undefined;
  return {
    netBank: Money.fromMinorUnits(median(recent.map((m) => m.netBank.minorUnits)), history.currency),
    mealCard: Money.fromMinorUnits(median(recent.map((m) => m.mealCard.minorUnits)), history.currency),
    basis: recent.map((m) => m.period),
  };
}
