import "server-only";
import { appTodayIso } from "./db.js";
import { getLoanSchedule, periodsElapsedBefore, MissingRateDataError } from "./loanService.js";
import { convertMoneyToCurrency } from "./exchangeRateService.js";
import { loadSimulationInputs } from "./simulationBuilders.js";
import { type IncomeView } from "./payslipService.js";
import { IsoDate } from "../../engine/dates/isoDate.js";
import { Money } from "../../engine/money/money.js";
import { buildSalaryInsights, type SalaryInsights } from "../../engine/payslips/salaryInsights.js";
import { compareLumpSum, type DebtLine } from "../../engine/prepayment/annualLumpSum.js";

/** What's left on the plan's loans today, their current instalments and average rate, and each loan. */
async function debtToday(currency: string): Promise<{ outstanding: Money; monthlyPayment: Money; annualRate?: number; lines: DebtLine[] }> {
  const { loans } = await loadSimulationInputs();
  const today = IsoDate.fromString(await appTodayIso());
  let outstanding = Money.zero(currency);
  let monthlyPayment = Money.zero(currency);
  let weightedRate = 0;
  const lines: DebtLine[] = [];
  for (const loan of loans) {
    try {
      const entry = getLoanSchedule(loan)[periodsElapsedBefore(loan, today)];
      if (!entry) continue;
      const principal = await convertMoneyToCurrency(entry.openingPrincipal, currency);
      outstanding = outstanding.add(principal);
      monthlyPayment = monthlyPayment.add(await convertMoneyToCurrency(entry.totalCashOutflow, currency));
      weightedRate += Number(entry.rate.toString()) * Number(principal.toDecimalString());
      const penalty = loan.prepaymentPenalty;
      lines.push({
        id: loan.id,
        name: loan.name,
        balance: Number(principal.toDecimalString()),
        monthlyPayment: Number((await convertMoneyToCurrency(entry.totalCashOutflow, currency)).toDecimalString()),
        annualRate: Number(entry.rate.toString()),
        ...(penalty.type === "percentage" ? { penaltyRate: Number(penalty.rate.toString()) } : {}),
        ...(penalty.type === "fixed" ? { penaltyFixed: Number(penalty.fixedAmount.toDecimalString()) } : {}),
      });
    } catch (error) {
      if (!(error instanceof MissingRateDataError)) throw error;
    }
  }
  const total = Number(outstanding.toDecimalString());
  return { outstanding, monthlyPayment, lines, ...(total > 0 ? { annualRate: weightedRate / total } : {}) };
}

/** Insights for the payslips page, from its view (payslips + Social Security) and the plan's loans. */
export async function getSalaryInsights(view: IncomeView): Promise<SalaryInsights | undefined> {
  const years = view.summary.years;
  const currency = years[0]?.averageMonthlyGross.currency ?? "EUR";
  const currentYear = Number((await appTodayIso()).slice(0, 4));
  const thisYear = view.history?.months.filter((m) => m.period.startsWith(`${currentYear}-`)) ?? [];
  const currentYearActual =
    thisYear.length > 0 ? { net: thisYear.reduce((s, m) => s.add(m.netTotal), Money.zero(currency)), months: thisYear.length } : undefined;
  // A regular month: the bank part of the salary estimate plus the meal card, i.e. its net.
  const baseMonthlyNet = view.estimate ? view.estimate.netBank.add(view.estimate.mealCard) : undefined;
  const today = await appTodayIso();
  const debt = await debtToday(currency);
  const insights = buildSalaryInsights({
    years,
    currentYear,
    ...(currentYearActual ? { currentYearActual } : {}),
    ...(baseMonthlyNet ? { baseMonthlyNet } : {}),
    debt,
  });
  // The yearly bonus (the largest recurring extra from the payslips) put into the loans.
  const bonus = [...(view.extraPay?.months ?? [])].filter((m) => m.recurring).sort((a, b) => (b.latest.compare(a.latest) > 0 ? 1 : -1))[0];
  if (insights?.debt && bonus && debt.lines.length > 0) {
    const amount = Number(bonus.latest.toDecimalString());
    const startMonth = (Number(today.slice(5, 7)) % 12) + 1;
    const c = compareLumpSum(debt.lines, startMonth, { amount, month: bonus.month });
    insights.debt.withBonus = {
      amount,
      month: bonus.month,
      ...(c.baseline.months !== undefined ? { baselineYears: c.baseline.months / 12 } : {}),
      ...(c.withLumpSum.months !== undefined ? { years: c.withLumpSum.months / 12 } : {}),
      interestSaved: c.interestSaved,
      ...(c.monthsSaved !== undefined ? { yearsSaved: c.monthsSaved / 12 } : {}),
    };
  }
  return insights;
}
