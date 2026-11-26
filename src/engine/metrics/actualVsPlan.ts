import { Money } from "../money/money.js";
import { type IsoDate } from "../dates/isoDate.js";

/**
 * Real spending (from imported bank movements) against the plan (configured recurring
 * expenses as an average month), per calendar month and per category. The plan is the
 * *current* one, applied to every month: "had my plan been in place, how far off would
 * it have been?". Months are the last `maxMonths` complete calendar months the history
 * covers, plus the running month (flagged incomplete) when the history ends mid-month.
 * Averages and deviations use complete months only.
 */

export interface SpendingMovement {
  date: IsoDate;
  /** Positive, in the comparison currency. */
  amount: Money;
  category: string;
  /** Bank description, for drilling into a category. */
  description?: string;
}

export interface PlannedCategory {
  category: string;
  /** Planned spending in an average month, in the comparison currency. */
  monthly: Money;
}

export interface MonthActuals {
  /** "YYYY-MM". */
  month: string;
  complete: boolean;
  total: Money;
  byCategory: Record<string, Money>;
}

export interface CategoryComparison {
  category: string;
  plan: Money;
  /** Mean of the complete months. */
  averageActual: Money;
  /** averageActual − plan: positive = spending more than planned. */
  deviation: Money;
  /** deviation ÷ plan, undefined when nothing is planned. */
  deviationShare: number | undefined;
}

export interface ActualVsPlan {
  currency: string;
  months: MonthActuals[];
  completeMonthCount: number;
  planTotal: Money;
  averageActualTotal: Money;
  categories: CategoryComparison[];
}

const monthKey = (d: IsoDate) => `${d.year}-${String(d.month).padStart(2, "0")}`;

function monthsCovered(historyStart: IsoDate, asOf: IsoDate, maxMonths: number): { month: string; complete: boolean }[] {
  const index = (d: IsoDate) => d.year * 12 + d.month - 1;
  const firstComplete = historyStart.day === 1 ? index(historyStart) : index(historyStart) + 1;
  const asOfIsMonthEnd = asOf.addDays(1).month !== asOf.month;
  const lastComplete = asOfIsMonthEnd ? index(asOf) : index(asOf) - 1;
  const out: { month: string; complete: boolean }[] = [];
  for (let m = Math.max(firstComplete, lastComplete - maxMonths + 1); m <= lastComplete; m++) {
    out.push({ month: `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}`, complete: true });
  }
  if (!asOfIsMonthEnd && index(asOf) >= index(historyStart)) out.push({ month: monthKey(asOf), complete: false });
  return out;
}

export function compareActualToPlan(params: {
  currency: string;
  movements: readonly SpendingMovement[];
  plan: readonly PlannedCategory[];
  historyStart: IsoDate;
  asOf: IsoDate;
  maxMonths?: number;
}): ActualVsPlan {
  const { currency } = params;
  const zero = Money.zero(currency);
  const monthList = monthsCovered(params.historyStart, params.asOf, params.maxMonths ?? 12);
  const months: MonthActuals[] = monthList.map((m) => ({ ...m, total: zero, byCategory: {} }));
  const byMonth = new Map(months.map((m) => [m.month, m]));

  for (const mv of params.movements) {
    if (mv.date.isAfter(params.asOf)) continue;
    const month = byMonth.get(monthKey(mv.date));
    if (!month) continue;
    month.total = month.total.add(mv.amount);
    month.byCategory[mv.category] = (month.byCategory[mv.category] ?? zero).add(mv.amount);
  }

  const complete = months.filter((m) => m.complete);
  const average = (pick: (m: MonthActuals) => Money) =>
    complete.length === 0 ? zero : complete.reduce((acc, m) => acc.add(pick(m)), zero).mulFraction(1n, BigInt(complete.length));

  const planByCategory = new Map<string, Money>();
  for (const p of params.plan) planByCategory.set(p.category, (planByCategory.get(p.category) ?? zero).add(p.monthly));
  const categoryNames = new Set([...planByCategory.keys(), ...months.flatMap((m) => Object.keys(m.byCategory))]);

  const categories: CategoryComparison[] = [...categoryNames]
    .map((category) => {
      const plan = planByCategory.get(category) ?? zero;
      const averageActual = average((m) => m.byCategory[category] ?? zero);
      const deviation = averageActual.sub(plan);
      return {
        category,
        plan,
        averageActual,
        deviation,
        deviationShare: plan.isPositive() ? Number(deviation.toDecimalString()) / Number(plan.toDecimalString()) : undefined,
      };
    })
    .sort((a, b) => b.averageActual.max(b.plan).compare(a.averageActual.max(a.plan)) || a.category.localeCompare(b.category));

  return {
    currency,
    months,
    completeMonthCount: complete.length,
    planTotal: [...planByCategory.values()].reduce((acc, v) => acc.add(v), zero),
    averageActualTotal: average((m) => m.total),
    categories,
  };
}
