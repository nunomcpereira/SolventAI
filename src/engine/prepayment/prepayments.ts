import { generateAmortizationSchedule, type AmortizationEntry, type AmortizationInput } from "../amortization/amortization.js";
import { applyPrepayment, type PrepaymentInput, type PrepaymentResult, type PrepaymentStrategy, type PrepaymentPenaltyRule } from "./prepayment.js";

export interface PlannedPrepayment {
  /** Caller's id, to match each result back. */
  id: string;
  /** Periods of the loan's own schedule elapsed before it (as in applyPrepayment). */
  periodsElapsed: number;
  amount: PrepaymentInput["prepaymentAmount"];
  strategy: PrepaymentStrategy;
}

export interface AppliedPrepayment {
  id: string;
  /** Its effect on the loan as it stood just before (after any earlier prepayment). */
  result: PrepaymentResult;
  /** Index into `result`'s schedules of the first period after the prepayment. */
  localPeriodsElapsed: number;
}

export interface PrepaymentsResult {
  /** The loan's whole schedule with every prepayment, numbered on the loan's own periods. */
  schedule: AmortizationEntry[];
  applied: AppliedPrepayment[];
  /** Prepayments after the loan was already paid off (nothing left to pay down). */
  skipped: string[];
}

/**
 * Applies several prepayments to one loan, in date order: each one works on the loan as
 * the previous ones left it (lower balance, lower instalment or shorter term), so a yearly
 * prepayment can be simulated. After each one, the rest of the loan is treated as a new
 * loan from that point, with the same rates, fees and remaining term.
 */
export function applyPrepayments(
  original: PrepaymentInput["originalSchedule"],
  prepayments: readonly PlannedPrepayment[],
  penaltyRule: PrepaymentPenaltyRule,
): PrepaymentsResult {
  const sorted = [...prepayments].sort((a, b) => a.periodsElapsed - b.periodsElapsed || (a.id < b.id ? -1 : 1));
  let current: PrepaymentInput["originalSchedule"] | undefined = original;
  let offset = 0;
  const prefix: AmortizationEntry[] = [];
  let tail: AmortizationEntry[] | undefined;
  const applied: AppliedPrepayment[] = [];
  const skipped: string[] = [];

  for (const p of sorted) {
    const local = Math.max(p.periodsElapsed - offset, 0);
    if (!current || local >= current.numberOfPeriods || !p.amount.isPositive()) {
      skipped.push(p.id);
      continue;
    }
    const result = applyPrepayment({ originalSchedule: current, periodsElapsed: local, prepaymentAmount: p.amount, strategy: p.strategy, penaltyRule });
    applied.push({ id: p.id, result, localPeriodsElapsed: local });
    const renumber = (e: AmortizationEntry) => ({ ...e, period: e.period + offset });
    prefix.push(...result.newSchedule.slice(0, local).map(renumber));
    const post = result.newSchedule.slice(local).map(renumber);
    tail = post;
    if (post.length === 0) {
      current = undefined;
      continue;
    }
    const prev: PrepaymentInput["originalSchedule"] = current;
    const shift = local;
    current = {
      ...prev,
      principal: result.principalAfterPrepayment,
      startDate: local > 0 ? result.newSchedule[local - 1]!.date : prev.startDate,
      numberOfPeriods: post.length,
      annualRateForPeriod: (i, start, end) => prev.annualRateForPeriod(i + shift, start, end),
      ...(prev.feeForPeriod ? { feeForPeriod: (i: number) => prev.feeForPeriod!(i + shift) } : {}),
    };
    offset += local;
  }

  if (applied.length === 0) {
    return { schedule: generateAmortizationSchedule(original as AmortizationInput), applied, skipped };
  }
  return { schedule: [...prefix, ...(tail ?? [])], applied, skipped };
}
