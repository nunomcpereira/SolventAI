import { Money } from "../money/money.js";
import { type IncomeHistory, type YearIncome } from "./incomeHistory.js";

/**
 * The yearly "career" statement from Social Security (Segurança Social Direta, "Extrato
 * anual da carreira contributiva"): for each year, the days worked and the gross pay the
 * employers declared. It fills in years, or months, the payslip folder doesn't cover.
 * Only the year rows are read; the holder's name and number are never kept.
 */

export interface DeclaredYear {
  year: number;
  /** Days with declared pay (30 per month; above 360 when two jobs overlapped). */
  days: number;
  gross: Money;
}

/**
 * One year of the tax return (IRS, Modelo 3): the holder's own employment income from
 * Annex A, and the household's final settlement. Annex A holds every employer's taxable
 * pay, so it fills years without payslips exactly; it leaves out tax-free pay (meal
 * allowance, travel allowances) like the Social Security statement.
 */
export interface TaxYear {
  year: number;
  /** Taxable employment income (Annex A, own rows). */
  gross: Money;
  /** IRS withheld at source, surcharge included. */
  withheld: Money;
  /** Social Security contributions. */
  socialSecurity: Money;
  /** The household's settlement: positive a refund, negative a payment. */
  householdResult?: Money;
  /** Filed jointly, so householdResult covers the couple. */
  joint?: boolean;
}

export type CareerStatementErrorCode = "not_a_statement" | "no_years";

export class CareerStatementParseError extends Error {
  constructor(public readonly code: CareerStatementErrorCode) {
    super(code === "not_a_statement" ? "Not a Social Security career statement" : "No years found in the statement");
    this.name = "CareerStatementParseError";
  }
}

const YEAR_ROW = /^((?:19|20)\d{2})\s+(\d{1,3}(?:,\d+)?)\s+([\d\s.]+,\d{2})\s*€?$/u;

function amountMinorUnits(text: string): bigint {
  const digits = text.replace(/[\s.  €]/gu, "").replace(",", "");
  return BigInt(digits);
}

export function parseCareerStatement(rows: readonly (readonly string[])[], currency = "EUR"): DeclaredYear[] {
  const text = rows.map((r) => r.join(" ")).join("\n").toLowerCase();
  if (!text.includes("carreira contributiva")) throw new CareerStatementParseError("not_a_statement");
  const byYear = new Map<number, DeclaredYear>();
  for (const row of rows) {
    const m = YEAR_ROW.exec(row.join(" ").replace(/[  ]/gu, " ").trim());
    if (!m) continue;
    const year = Number(m[1]);
    byYear.set(year, { year, days: Number(m[2]!.replace(",", ".")), gross: Money.fromMinorUnits(amountMinorUnits(m[3]!), currency) });
  }
  if (byYear.size === 0) throw new CareerStatementParseError("no_years");
  return [...byYear.values()].sort((a, b) => a.year - b.year);
}

export interface YearSummary {
  year: number;
  /**
   * "payslips": figures from the payslips; "tax": from the tax return (gross, IRS and
   * Social Security actually withheld); "declared": gross from Social Security, net estimated.
   */
  source: "payslips" | "tax" | "declared";
  tax?: TaxYear;
  /** Months with a payslip on record. */
  payslipMonths: number;
  /** Months the figures stand for: payslip months, or declared days / 30 (at most 12). */
  monthsCovered: number;
  declared?: DeclaredYear;
  averageMonthlyGross: Money;
  /** Undefined when net can't be estimated (declared years and no payslips at all). */
  averageMonthlyNet?: Money;
  /**
   * The year's net: averageMonthlyNet × 12 for payslip years (so missing payslips don't
   * undercount them); for declared years the declared total × the net ratio, since the
   * statement already holds the whole year (a short summer job stays short).
   */
  annualizedNet?: Money;
  /** Net is an estimate: declared gross × the net/gross ratio of the payslips. */
  netEstimated: boolean;
  /** IRS withheld / gross, from the payslips (undefined without payslips that year). */
  effectiveIrsRate?: number;
  /** Change in average monthly gross vs the year before, when both cover most of their year. */
  grossGrowth?: number;
}

export interface YearSummaries {
  years: YearSummary[];
  /** Sum of every year's annualizedNet. */
  totalAnnualizedNet: Money;
}

const MIN_MONTHS_FOR_GROWTH = 10;
/**
 * With at least this many months of payslips a year uses them (average × 12). Fewer (or a
 * lone bonus payslip) say little about the year, so the statement is used instead. Declared
 * gross leaves out pay not subject to contributions (meal allowance, travel allowances), so
 * it runs below payslip gross and isn't mixed into years the payslips cover well.
 */
const MIN_PAYSLIP_MONTHS = 6;

const ratio = (a: Money, b: Money) => (b.isZero() ? 0 : Number(a.minorUnits) / Number(b.minorUnits));
const scale = (m: Money, factor: number) => Money.fromMinorUnits(BigInt(Math.round(Number(m.minorUnits) * factor)), m.currency);

/** Net/gross ratio for a year without payslips: the nearest year with most of its payslips (else any). */
function nearestNetRatio(year: number, payslipYears: readonly YearIncome[]): number | undefined {
  const pick = (candidates: readonly YearIncome[]) =>
    [...candidates].sort((a, b) => Math.abs(a.year - year) - Math.abs(b.year - year) || a.year - b.year)[0];
  const best = pick(payslipYears.filter((y) => y.monthCount >= MIN_MONTHS_FOR_GROWTH)) ?? pick(payslipYears);
  return best ? ratio(best.netTotal, best.gross) : undefined;
}

/**
 * One row per year from the payslips and the Social Security statement. A year uses its
 * payslips when it has at least MIN_PAYSLIP_MONTHS of them; otherwise, when the statement
 * has it, its gross comes from the statement and its net is estimated with the net/gross
 * ratio of the nearest year with most of its payslips.
 */
export function summarizeYears(
  history: IncomeHistory | undefined,
  declared: readonly DeclaredYear[],
  currency = history?.currency ?? "EUR",
  taxYears: readonly TaxYear[] = [],
): YearSummaries {
  const payslipYears = history?.years ?? [];
  const byYear = new Map(payslipYears.map((y) => [y.year, y]));
  const declaredByYear = new Map(declared.map((d) => [d.year, d]));
  const taxByYear = new Map(taxYears.map((t) => [t.year, t]));
  const allYears = [...new Set([...byYear.keys(), ...declaredByYear.keys(), ...taxByYear.keys()])].sort((a, b) => a - b);

  const years: YearSummary[] = [];
  for (const year of allYears) {
    const p = byYear.get(year);
    const d = declaredByYear.get(year);
    const tax = taxByYear.get(year);
    const declaredMonths = d ? Math.min(d.days, 360) / 30 : 0;
    const taxMonths = tax ? (d && declaredMonths > 0 ? declaredMonths : 12) : 0;
    let row: YearSummary;
    if (tax && !tax.gross.isZero() && (!p || p.monthCount < MIN_PAYSLIP_MONTHS)) {
      // The tax return has the year's exact taxable pay and what was withheld from it.
      const net = tax.gross.sub(tax.withheld).sub(tax.socialSecurity);
      row = {
        year,
        source: "tax",
        tax,
        payslipMonths: p?.monthCount ?? 0,
        monthsCovered: taxMonths,
        ...(d ? { declared: d } : {}),
        averageMonthlyGross: scale(tax.gross, 1 / taxMonths),
        averageMonthlyNet: scale(net, 1 / taxMonths),
        annualizedNet: net,
        netEstimated: false,
        effectiveIrsRate: ratio(tax.withheld, tax.gross),
      };
    } else if (d && declaredMonths > 0 && (!p || (p.monthCount < MIN_PAYSLIP_MONTHS && declaredMonths > p.monthCount))) {
      const averageMonthlyGross = scale(d.gross, 1 / declaredMonths);
      const netRatio = nearestNetRatio(year, payslipYears);
      const averageMonthlyNet = netRatio === undefined ? undefined : scale(averageMonthlyGross, netRatio);
      const yearNet = netRatio === undefined ? undefined : scale(d.gross, netRatio);
      row = {
        year,
        source: "declared",
        payslipMonths: p?.monthCount ?? 0,
        monthsCovered: declaredMonths,
        declared: d,
        averageMonthlyGross,
        ...(averageMonthlyNet && yearNet ? { averageMonthlyNet, annualizedNet: yearNet } : {}),
        netEstimated: true,
      };
    } else if (p) {
      row = {
        year,
        source: "payslips",
        payslipMonths: p.monthCount,
        monthsCovered: p.monthCount,
        ...(d ? { declared: d } : {}),
        ...(tax ? { tax } : {}),
        averageMonthlyGross: p.averageMonthlyGross,
        averageMonthlyNet: p.averageMonthlyNet,
        annualizedNet: p.annualizedNet,
        netEstimated: false,
        effectiveIrsRate: p.effectiveIrsRate,
      };
    } else {
      continue;
    }
    const previous = years.at(-1);
    if (
      previous &&
      previous.year === year - 1 &&
      previous.monthsCovered >= MIN_MONTHS_FOR_GROWTH &&
      row.monthsCovered >= MIN_MONTHS_FOR_GROWTH &&
      !previous.averageMonthlyGross.isZero()
    ) {
      row.grossGrowth = ratio(row.averageMonthlyGross, previous.averageMonthlyGross) - 1;
    }
    years.push(row);
  }
  const totalAnnualizedNet = years.reduce((s, y) => (y.annualizedNet ? s.add(y.annualizedNet) : s), Money.zero(currency));
  return { years, totalAnnualizedNet };
}
