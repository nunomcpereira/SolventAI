import { Money } from "../money/money.js";
import { type IncomeHistory } from "./incomeHistory.js";
import { type TaxYear } from "./declaredCareer.js";

/**
 * Pay beyond the regular monthly salary, found in the payslips: a month whose net to the
 * bank is well above the typical month (a yearly bonus, a profit share, a back-pay of a
 * raise). Grouped by calendar month, so a bonus paid every April shows up as one item.
 */
export interface ExtraPayMonth {
  /** Calendar month, 1–12. */
  month: number;
  /** The extra (above the typical month) in the most recent occurrence. */
  latest: Money;
  latestPeriod: string;
  /** Every occurrence, oldest first. */
  occurrences: { period: string; extra: Money }[];
  /** Seen in more than one year. */
  recurring: boolean;
}

export interface ExtraPay {
  /** Typical monthly net to the bank over the window (median). */
  typicalMonth: Money;
  months: ExtraPayMonth[];
}

/** An extra counts when the month's net is this much above the typical month. */
const EXTRA_THRESHOLD = 0.25;

function median(values: readonly bigint[]): bigint {
  const sorted = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2n;
}

/** Extra pay months in the latest `windowMonths` months of payslips. */
export function detectExtraPay(history: IncomeHistory, windowMonths = 24): ExtraPay | undefined {
  const recent = history.months.slice(-windowMonths);
  if (recent.length < 6) return undefined;
  const currency = history.currency;
  const typical = median(recent.map((m) => m.netBank.minorUnits));
  const threshold = (typical * BigInt(Math.round(EXTRA_THRESHOLD * 100))) / 100n;
  const byMonth = new Map<number, { period: string; extra: Money }[]>();
  for (const m of recent) {
    const extra = m.netBank.minorUnits - typical;
    if (extra <= threshold) continue;
    const month = Number(m.period.slice(5, 7));
    byMonth.set(month, [...(byMonth.get(month) ?? []), { period: m.period, extra: Money.fromMinorUnits(extra, currency) }]);
  }
  const months: ExtraPayMonth[] = [...byMonth.entries()]
    .map(([month, occurrences]) => {
      const last = occurrences.at(-1)!;
      return {
        month,
        latest: last.extra,
        latestPeriod: last.period,
        occurrences,
        recurring: new Set(occurrences.map((o) => o.period.slice(0, 4))).size > 1,
      };
    })
    .sort((a, b) => a.month - b.month);
  return { typicalMonth: Money.fromMinorUnits(typical, currency), months };
}

/**
 * The yearly IRS settlement to expect: the latest return's result (the household's,
 * when filed jointly), refunds usually paid in July and payments due by the end of August.
 */
export interface ExpectedTaxSettlement {
  /** Income year it was based on. */
  basedOn: number;
  /** Positive a refund, negative a payment. */
  amount: Money;
  /** Calendar month it usually lands in. */
  month: number;
}

export function expectedTaxSettlement(taxYears: readonly TaxYear[]): ExpectedTaxSettlement | undefined {
  const latest = [...taxYears].filter((t) => t.householdResult && !t.householdResult.isZero()).sort((a, b) => a.year - b.year).at(-1);
  if (!latest) return undefined;
  const amount = latest.householdResult!;
  return { basedOn: latest.year, amount, month: amount.isPositive() ? 7 : 8 };
}

/** First day of the next `month` (1–12) strictly after `today` ("YYYY-MM-DD"). */
export function nextOccurrence(month: number, today: string): string {
  const year = Number(today.slice(0, 4));
  const current = Number(today.slice(5, 7));
  const y = month > current ? year : year + 1;
  return `${y}-${String(month).padStart(2, "0")}-01`;
}
