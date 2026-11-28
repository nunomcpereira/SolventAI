import { describe, expect, it } from "vitest";
import { IsoDate } from "../dates/isoDate.js";
import { Money, sumMoney } from "../money/money.js";
import { Decimal } from "../money/decimal.js";
import { generateAmortizationSchedule } from "../amortization/amortization.js";
import { applyPrepayment } from "./prepayment.js";
import { applyPrepayments } from "./prepayments.js";

const loan = {
  principal: Money.fromDecimalString("100000.00", "EUR"),
  startDate: IsoDate.fromString("2026-01-01"),
  numberOfPeriods: 120,
  paymentFrequency: "monthly" as const,
  dayCountConvention: "30/360" as const,
  amortizationType: "french" as const,
  annualRateForPeriod: () => Decimal.fromString("0.04"),
};
const eur = (v: string) => Money.fromDecimalString(v, "EUR");
const interest = (s: { interest: Money }[]) => sumMoney("EUR", s.map((e) => e.interest));

describe("applyPrepayments", () => {
  it("with one prepayment matches applyPrepayment", () => {
    const one = applyPrepayment({ originalSchedule: loan, periodsElapsed: 12, prepaymentAmount: eur("10000"), strategy: "reduce_payment", penaltyRule: { type: "none" } });
    const many = applyPrepayments(loan, [{ id: "a", periodsElapsed: 12, amount: eur("10000"), strategy: "reduce_payment" }], { type: "none" });
    expect(many.schedule.map((e) => e.totalCashOutflow.toDecimalString())).toEqual(one.newSchedule.map((e) => e.totalCashOutflow.toDecimalString()));
  });

  it("layers yearly prepayments, each on what the previous left", () => {
    const yearly = [12, 24, 36].map((p, i) => ({ id: `p${i}`, periodsElapsed: p, amount: eur("10000"), strategy: "shorten_term" as const }));
    const r = applyPrepayments(loan, yearly, { type: "none" });
    expect(r.applied.map((a) => a.id)).toEqual(["p0", "p1", "p2"]);
    // Periods continue without gaps, and the loan ends paid off and much sooner.
    expect(r.schedule.map((e) => e.period)).toEqual(r.schedule.map((_, i) => i + 1));
    expect(r.schedule.at(-1)!.closingPrincipal.isZero()).toBe(true);
    // Balance right after the 2nd prepayment is the balance before it minus 10 000.
    expect(r.schedule[24]!.openingPrincipal.toDecimalString()).toBe(r.schedule[23]!.closingPrincipal.sub(eur("10000")).toDecimalString());
    // Each layer saves interest on top of the previous ones.
    const single = applyPrepayments(loan, [yearly[0]!], { type: "none" });
    expect(r.schedule.length).toBeLessThan(single.schedule.length - 20);
    expect(interest(r.schedule).compare(interest(single.schedule))).toBeLessThan(0);
    expect(interest(single.schedule).compare(interest(generateAmortizationSchedule(loan)))).toBeLessThan(0);
  });

  it("skips a prepayment once the loan is paid off", () => {
    const r = applyPrepayments(
      loan,
      [
        { id: "all", periodsElapsed: 6, amount: eur("200000"), strategy: "reduce_payment" },
        { id: "late", periodsElapsed: 18, amount: eur("1000"), strategy: "reduce_payment" },
      ],
      { type: "none" },
    );
    expect(r.skipped).toEqual(["late"]);
    expect(r.schedule).toHaveLength(6);
  });
});
