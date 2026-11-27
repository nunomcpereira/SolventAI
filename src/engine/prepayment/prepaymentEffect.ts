import { Money } from "../money/money.js";
import { type PrepaymentResult } from "./prepayment.js";

/**
 * What a prepayment does to the loan and to the cash in the accounts: the cash that
 * leaves now, the instalment before and after, how many instalments fewer, the interest
 * saved over the loan's life, and how many months of lower instalments it takes to get
 * the cash back ("reduce payment" only — a shorter term keeps the same instalment).
 */
export interface PrepaymentEffect {
  cashOut: Money;
  penalty: Money;
  paymentBefore: Money;
  paymentAfter: Money;
  monthlySaving: Money;
  monthsSaved: number;
  interestSaved: Money;
  /** Interest saved minus the penalty. */
  netGain: Money;
  /** Months of lower instalments until they add up to the cash paid out. */
  breakEvenMonths?: number;
}

export function summarizePrepayment(result: PrepaymentResult, periodsElapsed: number): PrepaymentEffect {
  const currency = result.totalCashOutflow.currency;
  const zero = Money.zero(currency);
  const paymentBefore = result.originalSchedule[periodsElapsed]?.totalCashOutflow ?? zero;
  const paymentAfter = result.newSchedule[periodsElapsed]?.totalCashOutflow ?? zero;
  const monthlySaving = paymentBefore.sub(paymentAfter);
  const saving = Number(monthlySaving.minorUnits);
  return {
    cashOut: result.totalCashOutflow,
    penalty: result.penalty,
    paymentBefore,
    paymentAfter,
    monthlySaving,
    monthsSaved: result.originalSchedule.length - result.newSchedule.length,
    interestSaved: result.interestSaved,
    netGain: result.interestSaved.sub(result.penalty),
    ...(saving > 0 ? { breakEvenMonths: Math.ceil(Number(result.totalCashOutflow.minorUnits) / saving) } : {}),
  };
}
