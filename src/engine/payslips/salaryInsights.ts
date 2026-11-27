import { Money } from "../money/money.js";
import {
  AVG_WAGE_NET_SHARE,
  MIN_WAGE_NET_SHARE,
  PT_AVG_GROSS_MONTHLY,
  PT_COST_OF_LIVING,
  PT_HOUSE_PRICE_M2,
  PT_INFLATION,
  PT_IT_SALARY_GROWTH,
  PT_MIN_WAGE_GROSS,
  type YearTable,
} from "../benchmarks/portugal.js";
import { type YearSummary } from "./declaredCareer.js";

/**
 * Salary insights: a year's net pay set against Portuguese benchmarks (minimum and
 * average wage, inflation, the IT market, house prices and cost of living), plus forward
 * projections (raises, financial independence, paying off debt). Plain numbers in the
 * salary's currency (euros); wording is left to the page.
 */

export interface SalaryInsightsInput {
  years: readonly YearSummary[];
  /** The current year, projected to December when it isn't complete. */
  currentYear: number;
  /** Net paid so far this year and over how many months (from the payslips). */
  currentYearActual?: { net: Money; months: number };
  /** A regular month's net (no bonus), used for the rest of this year and projections. */
  baseMonthlyNet?: Money;
  /** Debt from the plan (loans): what's left, the monthly instalments and their rate. */
  debt?: { outstanding: Money; monthlyPayment: Money; annualRate?: number };
}

export interface InsightsYear {
  year: number;
  monthlyNet: number;
  annualNet: number;
  /** This year, with the remaining months projected. */
  projected: boolean;
  estimated: boolean;
  minWageNet?: number;
  avgWageNet?: number;
  multipleOfMinWage?: number;
  multipleOfAvgWage?: number;
  nominalGrowth?: number;
  inflation?: number;
  realGrowth?: number;
  itMarketGrowth?: number;
  /** Years of net pay to buy 100 m² at the national average price. */
  yearsFor100m2?: number;
  avgWorkerYearsFor100m2?: number;
}

export interface SalaryInsights {
  currency: string;
  current?: { year: number; annualNet: number; monthlyNet: number; baseMonthlyNet?: number; actualMonths: number; projected: boolean };
  /** From the first year with most of its months on record to the current one. */
  growth?: { fromYear: number; toYear: number; fromMonthly: number; toMonthly: number; nominal: number; inflation: number; real: number; negativeRealYears: number[] };
  total: { net: number; fromYear: number; toYear: number };
  years: InsightsYear[];
  /** Your salary index vs the IT market's, both from the same first year (1 = no change). */
  itMarket?: { fromYear: number; toYear: number; you: number; market: number };
  housing?: {
    fromYear: number;
    toYear: number;
    you: [number, number];
    avgWorker: [number, number];
    /** Growth over the period, as fractions. */
    housePrices: number;
    rents: number;
    food: number;
    energy: number;
    yourPay: number;
  };
  /** Annual net under three raise scenarios. */
  projections: { year: number; conservative: number; base: number; optimistic: number }[];
  fire?: { monthlyNet: number; options: { savingsRate: number; monthlySaving: number; target: number; years?: number }[] };
  debt?: {
    outstanding: number;
    monthlyPayment: number;
    annualRate: number;
    payoff: { monthly: number; years?: number; shareOfNet?: number }[];
    /** Putting the yearly bonus into the loans every year (set by the service). */
    withBonus?: { amount: number; month: number; baselineYears?: number; years?: number; interestSaved: number; yearsSaved?: number };
  };
  /** From the IRS returns: what was withheld from the salary and each year's settlement. */
  tax?: {
    rows: { year: number; gross: number; withheld: number; withheldRate: number; result?: number; joint?: boolean }[];
    /** Refunds received and payments made over those years (household settlements). */
    refunds: number;
    payments: number;
  };
}

const MIN_MONTHS_FOR_COMPARISON = 10;
const RAISES = { conservative: [0.03, 0.025, 0.025, 0.025], base: [0.05, 0.045, 0.045, 0.04], optimistic: [0.07, 0.06, 0.06, 0.055] };
const FIRE_RETURN = 0.07;
const FIRE_WITHDRAWAL = 0.04;
const FIRE_MAX_YEARS = 50;
const DEFAULT_DEBT_RATE = 0.035;

const num = (m: Money) => Number(m.toDecimalString());
const get = (t: YearTable, y: number): number | undefined => t[y];

/** Months for a loan of `principal` to be paid at `monthly` a month, at `annualRate`. */
export function monthsToRepay(principal: number, monthly: number, annualRate: number): number | undefined {
  if (principal <= 0) return 0;
  if (monthly <= 0) return undefined;
  const r = annualRate / 12;
  if (r === 0) return principal / monthly;
  if (monthly <= principal * r) return undefined;
  return -Math.log(1 - (r * principal) / monthly) / Math.log(1 + r);
}

/** Years of saving `monthly` at FIRE_RETURN until the pot reaches `target`. */
export function yearsToTarget(monthly: number, target: number, annualReturn = FIRE_RETURN): number | undefined {
  if (monthly <= 0) return undefined;
  const r = annualReturn / 12;
  let pot = 0;
  for (let month = 1; month <= FIRE_MAX_YEARS * 12; month++) {
    pot = pot * (1 + r) + monthly;
    if (pot >= target) return month / 12;
  }
  return undefined;
}

export function buildSalaryInsights(input: SalaryInsightsInput): SalaryInsights | undefined {
  const usable = input.years.filter((y) => y.averageMonthlyNet && y.annualizedNet);
  if (usable.length === 0) return undefined;
  const currency = usable[0]!.averageMonthlyGross.currency;
  const base = input.baseMonthlyNet ? num(input.baseMonthlyNet) : undefined;

  const years: InsightsYear[] = usable.map((y) => {
    let annualNet = num(y.annualizedNet!);
    let projected = false;
    if (y.year === input.currentYear && input.currentYearActual && input.currentYearActual.months < 12) {
      const remaining = 12 - input.currentYearActual.months;
      annualNet = num(input.currentYearActual.net) + remaining * (base ?? num(y.averageMonthlyNet!));
      projected = true;
    }
    const monthlyNet = annualNet / 12;
    const minGross = get(PT_MIN_WAGE_GROSS, y.year);
    const avgGross = get(PT_AVG_GROSS_MONTHLY, y.year);
    const price = get(PT_HOUSE_PRICE_M2, y.year);
    return {
      year: y.year,
      monthlyNet,
      annualNet,
      projected,
      estimated: y.netEstimated,
      ...(minGross ? { minWageNet: minGross * MIN_WAGE_NET_SHARE, multipleOfMinWage: monthlyNet / (minGross * MIN_WAGE_NET_SHARE) } : {}),
      ...(avgGross ? { avgWageNet: avgGross * AVG_WAGE_NET_SHARE, multipleOfAvgWage: monthlyNet / (avgGross * AVG_WAGE_NET_SHARE) } : {}),
      ...(price ? { yearsFor100m2: (price * 100) / annualNet } : {}),
      ...(price && avgGross ? { avgWorkerYearsFor100m2: (price * 100) / (avgGross * AVG_WAGE_NET_SHARE * 12) } : {}),
    };
  });
  // Year-on-year change only between consecutive years that both cover most of their months.
  const covered = new Map(usable.map((y) => [y.year, y.monthsCovered >= MIN_MONTHS_FOR_COMPARISON || y.year === input.currentYear]));
  for (let i = 1; i < years.length; i++) {
    const prev = years[i - 1]!;
    const y = years[i]!;
    if (prev.year !== y.year - 1 || !covered.get(prev.year) || !covered.get(y.year)) continue;
    y.nominalGrowth = y.monthlyNet / prev.monthlyNet - 1;
    const inflation = get(PT_INFLATION, y.year);
    if (inflation !== undefined) {
      y.inflation = inflation;
      y.realGrowth = (1 + y.nominalGrowth) / (1 + inflation) - 1;
    }
    const it = get(PT_IT_SALARY_GROWTH, y.year);
    if (it !== undefined) y.itMarketGrowth = it;
  }

  const last = years.at(-1)!;
  const currentRow = years.find((y) => y.year === input.currentYear);
  const current = currentRow
    ? {
        year: currentRow.year,
        annualNet: currentRow.annualNet,
        monthlyNet: currentRow.monthlyNet,
        ...(base !== undefined ? { baseMonthlyNet: base } : {}),
        actualMonths: input.currentYearActual?.months ?? 12,
        projected: currentRow.projected,
      }
    : undefined;

  const first = years.find((y) => covered.get(y.year) && !y.estimated) ?? years.find((y) => covered.get(y.year));
  let growth: SalaryInsights["growth"];
  if (first && first.year < last.year) {
    let cumulative = 1;
    for (let y = first.year + 1; y <= last.year; y++) cumulative *= 1 + (get(PT_INFLATION, y) ?? 0);
    const nominal = last.monthlyNet / first.monthlyNet - 1;
    growth = {
      fromYear: first.year,
      toYear: last.year,
      fromMonthly: first.monthlyNet,
      toMonthly: last.monthlyNet,
      nominal,
      inflation: cumulative - 1,
      real: (1 + nominal) / cumulative - 1,
      negativeRealYears: years.filter((y) => y.year > first.year && y.realGrowth !== undefined && y.realGrowth < 0).map((y) => y.year),
    };
  }

  let itMarket: SalaryInsights["itMarket"];
  if (growth) {
    let market = 1;
    let known = false;
    for (let y = growth.fromYear + 1; y <= growth.toYear; y++) {
      const g = get(PT_IT_SALARY_GROWTH, y);
      if (g !== undefined) {
        market *= 1 + g;
        known = true;
      }
    }
    if (known) itMarket = { fromYear: growth.fromYear, toYear: growth.toYear, you: 1 + growth.nominal, market };
  }

  let housing: SalaryInsights["housing"];
  const housingYears = years.filter((y) => y.yearsFor100m2 !== undefined && y.avgWorkerYearsFor100m2 !== undefined && covered.get(y.year));
  const h0 = housingYears[0];
  const h1 = housingYears.at(-1);
  if (h0 && h1 && h0.year < h1.year) {
    const ratio = (t: YearTable) => (get(t, h1.year) ?? NaN) / (get(t, h0.year) ?? NaN) - 1;
    housing = {
      fromYear: h0.year,
      toYear: h1.year,
      you: [h0.yearsFor100m2!, h1.yearsFor100m2!],
      avgWorker: [h0.avgWorkerYearsFor100m2!, h1.avgWorkerYearsFor100m2!],
      housePrices: ratio(PT_HOUSE_PRICE_M2),
      rents: ratio(PT_COST_OF_LIVING.rents),
      food: ratio(PT_COST_OF_LIVING.food),
      energy: ratio(PT_COST_OF_LIVING.energy),
      yourPay: h1.monthlyNet / h0.monthlyNet - 1,
    };
  }

  const startAnnual = current?.annualNet ?? last.annualNet;
  const startYear = current?.year ?? last.year;
  const projections = RAISES.base.map((_, i) => {
    const grow = (rates: number[]) => rates.slice(0, i + 1).reduce((v, r) => v * (1 + r), startAnnual);
    return { year: startYear + i + 1, conservative: grow(RAISES.conservative), base: grow(RAISES.base), optimistic: grow(RAISES.optimistic) };
  });

  const fireBase = base ?? current?.monthlyNet ?? last.monthlyNet;
  const fire = {
    monthlyNet: fireBase,
    options: [0.2, 0.3, 0.4, 0.5].map((savingsRate) => {
      const monthlySaving = fireBase * savingsRate;
      const target = (fireBase * (1 - savingsRate) * 12) / FIRE_WITHDRAWAL;
      const years = yearsToTarget(monthlySaving, target);
      return { savingsRate, monthlySaving, target, ...(years !== undefined ? { years } : {}) };
    }),
  };

  let debt: SalaryInsights["debt"];
  if (input.debt && !input.debt.outstanding.isZero()) {
    const outstanding = num(input.debt.outstanding);
    const monthlyPayment = num(input.debt.monthlyPayment);
    const annualRate = input.debt.annualRate ?? DEFAULT_DEBT_RATE;
    const levels = [...new Set([monthlyPayment, 1000, 2000, 3000].map((v) => Math.round(v)).filter((v) => v > 0))].sort((a, b) => a - b);
    debt = {
      outstanding,
      monthlyPayment,
      annualRate,
      payoff: levels.map((monthly) => {
        const months = monthsToRepay(outstanding, monthly, annualRate);
        return { monthly, ...(months !== undefined ? { years: months / 12 } : {}), ...(fireBase > 0 ? { shareOfNet: monthly / fireBase } : {}) };
      }),
    };
  }

  const taxRows = input.years
    .filter((y) => y.tax)
    .map((y) => {
      const t = y.tax!;
      const gross = num(t.gross);
      const withheld = num(t.withheld);
      return {
        year: y.year,
        gross,
        withheld,
        withheldRate: gross > 0 ? withheld / gross : 0,
        ...(t.householdResult ? { result: num(t.householdResult) } : {}),
        ...(t.joint !== undefined ? { joint: t.joint } : {}),
      };
    });
  const tax =
    taxRows.length > 0
      ? {
          rows: taxRows,
          refunds: taxRows.reduce((s, r) => s + Math.max(r.result ?? 0, 0), 0),
          payments: taxRows.reduce((s, r) => s + Math.max(-(r.result ?? 0), 0), 0),
        }
      : undefined;

  return {
    currency,
    ...(tax ? { tax } : {}),
    ...(current ? { current } : {}),
    ...(growth ? { growth } : {}),
    total: { net: years.reduce((s, y) => s + y.annualNet, 0), fromYear: years[0]!.year, toYear: last.year },
    years,
    ...(itMarket ? { itMarket } : {}),
    ...(housing ? { housing } : {}),
    projections,
    fire,
    ...(debt ? { debt } : {}),
  };
}
