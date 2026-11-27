import { describe, expect, it } from "vitest";
import { IsoDate } from "../dates/isoDate.js";
import { Money } from "../money/money.js";
import { Decimal } from "../money/decimal.js";
import { applyPrepayment, type PrepaymentStrategy } from "./prepayment.js";
import { summarizePrepayment } from "./prepaymentEffect.js";

const run = (strategy: PrepaymentStrategy) =>
  applyPrepayment({
    originalSchedule: {
      principal: Money.fromDecimalString("100000.00", "EUR"),
      startDate: IsoDate.fromString("2026-01-01"),
      numberOfPeriods: 120,
      paymentFrequency: "monthly",
      dayCountConvention: "30/360",
      amortizationType: "french",
      annualRateForPeriod: () => Decimal.fromString("0.04"),
    },
    periodsElapsed: 12,
    prepaymentAmount: Money.fromDecimalString("20000.00", "EUR"),
    strategy,
    penaltyRule: { type: "percentage", rate: Decimal.fromString("0.005") },
  });

describe("summarizePrepayment", () => {
  it("lowers the instalment and pays the cash back over time when reducing the payment", () => {
    const e = summarizePrepayment(run("reduce_payment"), 12);
    expect(e.cashOut.toDecimalString()).toBe("20100.00");
    expect(e.penalty.toDecimalString()).toBe("100.00");
    expect(e.monthlySaving.isPositive()).toBe(true);
    expect(e.monthsSaved).toBe(0);
    expect(e.breakEvenMonths).toBeGreaterThan(80);
    expect(e.netGain.toDecimalString()).toBe(e.interestSaved.sub(e.penalty).toDecimalString());
  });

  it("keeps the instalment and ends sooner when shortening the term", () => {
    const e = summarizePrepayment(run("shorten_term"), 12);
    expect(e.monthlySaving.isZero()).toBe(true);
    expect(e.monthsSaved).toBeGreaterThan(20);
    expect(e.breakEvenMonths).toBeUndefined();
    expect(e.interestSaved.compare(summarizePrepayment(run("reduce_payment"), 12).interestSaved)).toBeGreaterThan(0);
  });
});
