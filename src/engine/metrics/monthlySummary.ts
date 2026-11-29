/**
 * One month of real money flows, from imported bank movements, against the months before
 * it and the plan: what came in, what was spent (by category), paid on loans and put
 * aside, and which categories moved most from their usual level. Plain numbers in one
 * currency; months are "YYYY-MM".
 */
export interface MonthFlows {
  month: string;
  income: number;
  /** Spending by category (positive amounts). */
  spending: Record<string, number>;
  /** Loan instalments paid (positive). */
  loans: number;
  /** Put into savings or investments (positive). */
  saved: number;
}

export interface CategoryChange {
  category: string;
  actual: number;
  /** Mean over the comparison months (0 when the category didn't appear then). */
  usual: number;
  change: number;
}

export interface MonthlySummary {
  month: string;
  income: number;
  spending: number;
  loans: number;
  saved: number;
  /** income − spending − loans: what stayed (in the accounts or put aside). */
  net: number;
  /** net ÷ income, when there was income. */
  savingsRate?: number;
  /** Means over up to the 12 months before, when there are any. */
  usual?: { months: number; income: number; spending: number; net: number };
  /** Planned spending in an average month, when there's a plan. */
  plannedSpending?: number;
  /** Categories that moved most from their usual level, biggest change first. */
  topChanges: CategoryChange[];
}

const total = (r: Record<string, number>) => Object.values(r).reduce((s, v) => s + v, 0);

export function summarizeMonth(
  flows: readonly MonthFlows[],
  month: string,
  options: { plannedSpending?: number; window?: number; top?: number } = {},
): MonthlySummary | undefined {
  const sorted = [...flows].sort((a, b) => a.month.localeCompare(b.month));
  const current = sorted.find((f) => f.month === month);
  if (!current) return undefined;
  const before = sorted.filter((f) => f.month < month).slice(-(options.window ?? 12));
  const spending = total(current.spending);
  const net = current.income - spending - current.loans;
  const mean = (pick: (f: MonthFlows) => number) => before.reduce((s, f) => s + pick(f), 0) / before.length;

  const categories = new Set([...Object.keys(current.spending), ...before.flatMap((f) => Object.keys(f.spending))]);
  const topChanges = [...categories]
    .map((category) => {
      const actual = current.spending[category] ?? 0;
      const usual = before.length > 0 ? mean((f) => f.spending[category] ?? 0) : 0;
      return { category, actual, usual, change: actual - usual };
    })
    .filter((c) => before.length > 0 && Math.abs(c.change) >= 1)
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
    .slice(0, options.top ?? 3);

  return {
    month,
    income: current.income,
    spending,
    loans: current.loans,
    saved: current.saved,
    net,
    ...(current.income > 0 ? { savingsRate: net / current.income } : {}),
    ...(before.length > 0
      ? {
          usual: {
            months: before.length,
            income: mean((f) => f.income),
            spending: mean((f) => total(f.spending)),
            net: mean((f) => f.income - total(f.spending) - f.loans),
          },
        }
      : {}),
    ...(options.plannedSpending !== undefined ? { plannedSpending: options.plannedSpending } : {}),
    topChanges,
  };
}
