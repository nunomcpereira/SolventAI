/**
 * Paying a lump sum into the loans every year (e.g. a yearly bonus), month by month:
 * each loan keeps its instalment, the lump sum goes to the loan with the highest rate
 * (then the next), lowering its balance so it ends sooner ("shorten term"). Compared with
 * not prepaying at all. Plain numbers in one currency; rates as fractions.
 */

export interface DebtLine {
  id: string;
  name: string;
  balance: number;
  monthlyPayment: number;
  annualRate: number;
  /** Prepayment fee as a fraction of the amount prepaid. */
  penaltyRate?: number;
  /** Prepayment fee as a fixed amount per prepayment. */
  penaltyFixed?: number;
}

export interface LumpSumPlan {
  amount: number;
  /** Calendar month it's paid in, 1–12. */
  month: number;
}

export interface DebtRun {
  /** Months until every loan is paid; undefined if not within the horizon. */
  months?: number;
  totalInterest: number;
  totalFees: number;
  loans: { id: string; name: string; months?: number }[];
}

export interface LumpSumComparison {
  baseline: DebtRun;
  withLumpSum: DebtRun;
  interestSaved: number;
  monthsSaved?: number;
}

const HORIZON_MONTHS = 600;

/** Runs the loans from `startMonth` (1–12, the month after today), with or without a yearly lump sum. */
export function runDebts(debts: readonly DebtLine[], startMonth: number, plan?: LumpSumPlan): DebtRun {
  const loans = debts.map((d) => ({ ...d, left: d.balance, paidAt: undefined as number | undefined }));
  let totalInterest = 0;
  let totalFees = 0;
  for (let i = 0; i < HORIZON_MONTHS && loans.some((l) => l.left > 0.005); i++) {
    const calendarMonth = ((startMonth - 1 + i) % 12) + 1;
    for (const l of loans) {
      if (l.left <= 0.005) continue;
      const interest = (l.left * l.annualRate) / 12;
      totalInterest += interest;
      l.left = Math.max(0, l.left + interest - Math.min(l.monthlyPayment, l.left + interest));
      if (l.left <= 0.005 && l.paidAt === undefined) l.paidAt = i + 1;
    }
    if (plan && plan.amount > 0 && calendarMonth === plan.month) {
      let cash = plan.amount;
      for (const l of [...loans].filter((x) => x.left > 0.005).sort((a, b) => b.annualRate - a.annualRate)) {
        if (cash <= (l.penaltyFixed ?? 0)) break;
        // Amount p such that p + fee(p) = cash, capped at what's left on the loan.
        const p = Math.min(l.left, (cash - (l.penaltyFixed ?? 0)) / (1 + (l.penaltyRate ?? 0)));
        const fee = (l.penaltyFixed ?? 0) + p * (l.penaltyRate ?? 0);
        l.left -= p;
        totalFees += fee;
        cash -= p + fee;
        if (l.left <= 0.005 && l.paidAt === undefined) l.paidAt = i + 1;
      }
    }
  }
  const allPaid = loans.every((l) => l.paidAt !== undefined || l.balance <= 0.005);
  return {
    ...(allPaid ? { months: Math.max(0, ...loans.map((l) => l.paidAt ?? 0)) } : {}),
    totalInterest,
    totalFees,
    loans: loans.map((l) => ({ id: l.id, name: l.name, ...(l.paidAt !== undefined ? { months: l.paidAt } : {}) })),
  };
}

export function compareLumpSum(debts: readonly DebtLine[], startMonth: number, plan: LumpSumPlan): LumpSumComparison {
  const baseline = runDebts(debts, startMonth);
  const withLumpSum = runDebts(debts, startMonth, plan);
  return {
    baseline,
    withLumpSum,
    interestSaved: baseline.totalInterest - withLumpSum.totalInterest - withLumpSum.totalFees,
    ...(baseline.months !== undefined && withLumpSum.months !== undefined ? { monthsSaved: baseline.months - withLumpSum.months } : {}),
  };
}
