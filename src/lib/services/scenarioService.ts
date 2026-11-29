import "server-only";
import { randomUUID } from "node:crypto";
import { appTodayIso, getDb } from "./db.js";
import { ensureSeeded } from "./seed.js";
import { createSqliteScenarioRepository } from "../db/repositories/index.js";
import { summarizePrepayment, type PrepaymentEffect } from "../../engine/prepayment/prepaymentEffect.js";
import { assetsValuer, listAssets } from "./assetsService.js";
import { type PrepaymentsResult } from "../../engine/prepayment/prepayments.js";
import { type Loan } from "../../domain/loans/loan.js";
import { computeLoanPrepayments, MissingRateDataError, type IndexRateOverride } from "./loanService.js";
import { IsoDate } from "../../engine/dates/isoDate.js";
import { Money } from "../../engine/money/money.js";
import { Decimal } from "../../engine/money/decimal.js";
import { runSimulation, type SimulationDebtPayment } from "../../engine/simulation/simulate.js";
import { expandRepeatingEvents } from "../../engine/simulation/events.js";
import { findLiquidityAlerts, type LiquidityAlerts } from "../../engine/metrics/liquidityAlerts.js";
import { getEmergencyFundMonths } from "./preferencesService.js";
import { type Scenario, type SimulationEvent, parseScenario } from "../../domain/scenarios/scenario.js";
import { totalLiquidity, availableLiquidity, minimumLiquidity, type PeriodLiquiditySnapshot } from "../../engine/metrics/liquidity.js";
import { computeEffortRate } from "../../engine/metrics/effortRate.js";
import { type SimulationProjectionPoint } from "./simulationService.js";
import { convertMoneyToCurrency } from "./exchangeRateService.js";
import {
  loadSimulationInputs,
  alignLoanScheduleToSimulation,
  buildSimulationIncomeItems,
  buildSimulationExpenseItems,
  buildSimulationTransferItems,
  buildSimulationAccounts,
  toLiquiditySnapshots,
} from "./simulationBuilders.js";
import { computeHistoricalProjection } from "./historyReplayService.js";

const HORIZON_MONTHS = 12;
/** How far ahead (months) the warnings look at most. */
const MAX_ALERT_MONTHS = 240;
/** Timeline navigation caps at 100 years out (offsets 0..1188 months) from HORIZON_START. */
export const MAX_TIMELINE_MONTH_OFFSET = 99 * HORIZON_MONTHS;

/**
 * Simulation period 1's calendar date — always the actual current date, computed
 * fresh on every call (never cached at module scope, since the server process
 * outlives a single day). This must track real "now", not a fixed epoch: an
 * account's stored balance is edited to reflect its CURRENT real-world value, so if
 * period 1 were some date in the past, every recurring income/expense that already
 * occurred between then and today would be simulated a second time on top of a
 * balance that already includes it — double-counting months of salary/rent that
 * already happened.
 */
function horizonStartToday(): Promise<string> {
  return appTodayIso();
}

/**
 * How many simulation periods (relative to HORIZON_START, i.e. simulation period 1)
 * have elapsed strictly before `date`. Never negative — a date before HORIZON_START
 * clamps to 0 (simulation period 1), since periods before the simulation starts don't
 * exist on this timeline.
 */
function simulationPeriodsElapsedBefore(horizonStart: IsoDate, date: IsoDate): number {
  return Math.max(horizonStart.monthsUntil(date), 0);
}

/**
 * How many of a loan's OWN periods (loan period 1 = loan.startDate) have already
 * elapsed by the time the simulation's period 1 begins. Positive when the loan
 * originated before HORIZON_START (the common case — most loans predate whatever
 * "today" the simulation starts from), negative when it starts after. Every loan
 * schedule this file feeds into the simulation must be shifted by this amount, or a
 * loan that's already partway through its life gets shown as if it just began (e.g.
 * still "in" its fixed-rate period on the timeline years after it actually rolled
 * over to variable, because periods 1..N of a fresh getLoanSchedule() were mistaken
 * for the loan's CURRENT periods instead of its very first ones).
 */
function loanPeriodOffsetAtHorizonStart(horizonStart: IsoDate, loan: { startDate: IsoDate }): number {
  return loan.startDate.monthsUntil(horizonStart);
}

export async function listScenarios(): Promise<Scenario[]> {
  const db = await getDb();
  await ensureSeeded(db);
  return createSqliteScenarioRepository(db).list();
}

export async function createScenario(name: string): Promise<Scenario> {
  const db = await getDb();
  const scenario = parseScenario({ id: randomUUID(), name, events: [] });
  await createSqliteScenarioRepository(db).save(scenario);
  return scenario;
}

export async function deleteScenario(id: string): Promise<void> {
  const db = await getDb();
  await createSqliteScenarioRepository(db).delete(id);
}

async function addScenarioEvent(scenarioId: string, event: SimulationEvent): Promise<void> {
  const db = await getDb();
  const repo = createSqliteScenarioRepository(db);
  const scenario = await repo.findById(scenarioId);
  if (!scenario) throw new Error(`Scenario "${scenarioId}" not found`);
  await repo.save({ ...scenario, events: [...scenario.events, event] });
}

/** Blank form input means "no end date" (the change applies indefinitely). */
function optionalEndDate(raw: string | undefined): { endDate: IsoDate } | Record<string, never> {
  const trimmed = raw?.trim() ?? "";
  return trimmed.length > 0 ? { endDate: IsoDate.fromString(trimmed) } : {};
}

function alsoStop(raw: string | undefined, mainIncomeId: string | undefined): { alsoStopIncomeIds: string[] } | Record<string, never> {
  const ids = [...new Set((raw ?? "").split(",").map((id) => id.trim()))].filter((id) => id.length > 0 && id !== mainIncomeId);
  return ids.length > 0 ? { alsoStopIncomeIds: ids } : {};
}

/** Builds a `SimulationEvent`'s payload from raw string form input, shared by both the
 * add and update event flows so the two stay in sync. */
export function buildEventPayload(eventType: string, input: Record<string, string>): SimulationEvent["payload"] {
  switch (eventType) {
    case "one_time_expense":
      return { type: "one_time_expense", accountId: input.accountId ?? "", amount: Money.fromDecimalString(input.amount ?? "0", input.currency ?? "EUR") };
    case "one_time_income":
      return { type: "one_time_income", accountId: input.accountId ?? "", amount: Money.fromDecimalString(input.amount ?? "0", input.currency ?? "EUR") };
    case "income_change":
      return {
        type: "income_change",
        incomeId: input.incomeId ?? "",
        newAmount: Money.fromDecimalString(input.newAmount ?? "0", input.currency ?? "EUR"),
        ...optionalEndDate(input.endDate),
        ...alsoStop(input.alsoStopIncomeIds, input.incomeId),
      };
    case "expense_change":
      return {
        type: "expense_change",
        expenseId: input.expenseId ?? "",
        newAmount: Money.fromDecimalString(input.newAmount ?? "0", input.currency ?? "EUR"),
        ...optionalEndDate(input.endDate),
      };
    case "prepayment":
      return {
        type: "prepayment",
        loanId: input.loanId ?? "",
        sourceAccountId: input.sourceAccountId ?? "",
        amount: Money.fromDecimalString(input.amount ?? "0", input.currency ?? "EUR"),
        strategy: input.strategy === "shorten_term" ? "shorten_term" : "reduce_payment",
        ...(input.repeatUntil?.trim() ? { repeatYearlyUntil: IsoDate.fromString(input.repeatUntil.trim()) } : {}),
      };
    case "account_transfer": {
      // Between the user's own accounts, same currency: what leaves one arrives in the other.
      const amount = Money.fromDecimalString(input.amount ?? "0", input.currency ?? "EUR");
      return { type: "account_transfer", fromAccountId: input.fromAccountId ?? "", toAccountId: input.toAccountId ?? "", amount, creditedAmount: amount };
    }
    case "rate_change":
      return {
        type: "rate_change",
        loanId: input.loanId ?? "",
        index: input.index ?? "",
        newAnnualValue: Decimal.fromString(input.newAnnualValuePercent ?? "0").div(Decimal.fromBigInt(100n)),
      };
    default:
      throw new Error(`Unknown scenario event type "${eventType}"`);
  }
}

function buildEvent(id: string, eventType: string, date: string, input: Record<string, string>): SimulationEvent {
  const eventDate = IsoDate.fromString(date);
  const payload = buildEventPayload(eventType, input);
  if ((payload.type === "income_change" || payload.type === "expense_change") && payload.endDate?.isBefore(eventDate)) {
    throw new Error("End date must not be before the event date");
  }
  if (payload.type === "prepayment" && payload.repeatYearlyUntil?.isBefore(eventDate)) {
    throw new Error("Repeat-until date must not be before the event date");
  }
  return { id, date: eventDate, payload };
}

/** Adds a new event to `scenarioId`, built from raw form input via `buildEventPayload`. */
export async function addEvent(scenarioId: string, eventType: string, date: string, input: Record<string, string>): Promise<void> {
  await addScenarioEvent(scenarioId, buildEvent(randomUUID(), eventType, date, input));
}

/** Replaces an existing event's date/payload in place, keeping its id. */
export async function updateEvent(
  scenarioId: string,
  eventId: string,
  eventType: string,
  date: string,
  input: Record<string, string>,
): Promise<void> {
  const db = await getDb();
  const repo = createSqliteScenarioRepository(db);
  const scenario = await repo.findById(scenarioId);
  if (!scenario) throw new Error(`Scenario "${scenarioId}" not found`);
  const updated = buildEvent(eventId, eventType, date, input);
  await repo.save({ ...scenario, events: scenario.events.map((e) => (e.id === eventId ? updated : e)) });
}

export async function deleteEvent(scenarioId: string, eventId: string): Promise<void> {
  const db = await getDb();
  const repo = createSqliteScenarioRepository(db);
  const scenario = await repo.findById(scenarioId);
  if (!scenario) throw new Error(`Scenario "${scenarioId}" not found`);
  await repo.save({ ...scenario, events: scenario.events.filter((e) => e.id !== eventId) });
}

export async function addOneTimeExpenseEvent(
  scenarioId: string,
  input: { accountId: string; date: string; amount: string; currency: string },
): Promise<void> {
  await addScenarioEvent(scenarioId, {
    id: randomUUID(),
    date: IsoDate.fromString(input.date),
    payload: {
      type: "one_time_expense",
      accountId: input.accountId,
      amount: Money.fromDecimalString(input.amount, input.currency),
    },
  });
}

/** A cash deposit at a point in time — e.g. a bonus, gift, or windfall — increasing an account's balance. */
export async function addOneTimeIncomeEvent(
  scenarioId: string,
  input: { accountId: string; date: string; amount: string; currency: string },
): Promise<void> {
  await addScenarioEvent(scenarioId, {
    id: randomUUID(),
    date: IsoDate.fromString(input.date),
    payload: {
      type: "one_time_income",
      accountId: input.accountId,
      amount: Money.fromDecimalString(input.amount, input.currency),
    },
  });
}

/** Changes a recurring income's amount from a given date onward — e.g. a salary cut or
 * (set to 0) a period of unemployment. */
export async function addIncomeChangeEvent(
  scenarioId: string,
  input: { incomeId: string; date: string; newAmount: string; currency: string },
): Promise<void> {
  await addScenarioEvent(scenarioId, {
    id: randomUUID(),
    date: IsoDate.fromString(input.date),
    payload: {
      type: "income_change",
      incomeId: input.incomeId,
      newAmount: Money.fromDecimalString(input.newAmount, input.currency),
    },
  });
}

/** Changes a recurring expense's amount from a given date onward. */
export async function addExpenseChangeEvent(
  scenarioId: string,
  input: { expenseId: string; date: string; newAmount: string; currency: string },
): Promise<void> {
  await addScenarioEvent(scenarioId, {
    id: randomUUID(),
    date: IsoDate.fromString(input.date),
    payload: {
      type: "expense_change",
      expenseId: input.expenseId,
      newAmount: Money.fromDecimalString(input.newAmount, input.currency),
    },
  });
}

/** Changes a variable-rate loan's index value (e.g. "what if Euribor 6M becomes 5%")
 * from a given date onward — periods before that date keep using the loan's currently
 * stored index value. Only affects loans whose rate references `index`.
 * `newAnnualValuePercent` is a plain percentage (e.g. "5" for 5%), matching how the
 * rate is shown/entered in the UI; it's converted to the engine's fractional form. */
export async function addRateChangeEvent(
  scenarioId: string,
  input: { loanId: string; index: string; date: string; newAnnualValuePercent: string },
): Promise<void> {
  await addScenarioEvent(scenarioId, {
    id: randomUUID(),
    date: IsoDate.fromString(input.date),
    payload: {
      type: "rate_change",
      loanId: input.loanId,
      index: input.index,
      newAnnualValue: Decimal.fromString(input.newAnnualValuePercent).div(Decimal.fromBigInt(100n)),
    },
  });
}

/**
 * A lump-sum prepayment ("amortização") against a loan as of a given date. `amount` is
 * the PRINCIPAL the user wants to pay down — the loan's own prepayment penalty (if any)
 * is computed and added on top when this event's actual cash impact is simulated (see
 * runScenarioAgainstBase's normalizeEventMoney), and the loan's remaining schedule is
 * recomputed under `strategy` for every run that includes this event.
 */
export async function addPrepaymentEvent(
  scenarioId: string,
  input: { loanId: string; sourceAccountId: string; date: string; amount: string; currency: string; strategy: "reduce_payment" | "shorten_term" },
): Promise<void> {
  await addScenarioEvent(scenarioId, {
    id: randomUUID(),
    date: IsoDate.fromString(input.date),
    payload: {
      type: "prepayment",
      loanId: input.loanId,
      sourceAccountId: input.sourceAccountId,
      amount: Money.fromDecimalString(input.amount, input.currency),
      strategy: input.strategy,
    },
  });
}

export interface ScenarioLiquidityImpact {
  availableLiquidityNow: string;
  projectedMinimumLiquidity: string;
}

export interface ScenarioRunResult {
  currency: string;
  accountIds: string[];
  monthOffset: number;
  /** Most negative `monthOffset` the timeline can be paged back to — bounded by the
   * earliest active account's creation date (0 when there's no history to replay). */
  minMonthOffset: number;
  /** ISO date of the first and last month in the currently displayed 12-month window. */
  windowStartDate: string;
  windowEndDate: string;
  baseProjection: SimulationProjectionPoint[];
  scenarioProjection: SimulationProjectionPoint[];
  /** Sparse real-balance checkpoints (see historyReplayService.computeHistoricalProjection)
   * falling inside the displayed window — empty wherever the window is entirely in the
   * future, since there's nothing "actual" to show yet. */
  actualLiquidity: { date: string; totalLiquidity: string }[];
  baseImpact: ScenarioLiquidityImpact;
  scenarioImpact: ScenarioLiquidityImpact;
  /**
   * Default effort rate (spec section 17) shown before the user hovers a specific
   * period on the chart — the active (scenario, or base if none selected) projection's
   * first period. Each `SimulationProjectionPoint` also carries its own
   * `effortRatePercent`, which the UI switches to live on hover.
   */
  effortRatePercent: string | undefined;
  /** The scenario with its prepayment events taken out, over the same window — only when
   * the scenario has prepayments, to show the liquidity they cost. */
  withoutPrepaymentsProjection?: SimulationProjectionPoint[];
  /** What each prepayment event does to its loan and to the cash. */
  prepaymentEffects: ScenarioPrepaymentEffect[];
  /** Whether any asset counts towards net worth. */
  hasAssets: boolean;
  /** Emergency fund: months of today's outgoings (expenses + instalments), and that amount. */
  emergencyFund?: { months: number; amount: string };
  /** Warnings over the forward run of the active (scenario, or base) projection. */
  alerts: LiquidityAlerts;
}

export interface ScenarioPrepaymentEffect {
  eventId: string;
  loanId: string;
  date: string;
  strategy: "reduce_payment" | "shorten_term";
  /** False when the loan was already paid off by then. */
  applied: boolean;
  effect?: PrepaymentEffect;
}

/**
 * Runs the immutable base scenario (no events) alongside `scenario`'s own events layered
 * on top. `monthOffset` (minMonthOffset..MAX_TIMELINE_MONTH_OFFSET, clamped) slides a
 * 12-month window across the timeline — 0 shows the next 12 months from today, 1 shifts
 * the window forward by a single month, -1 shifts it one month into the past, etc.
 * Negative offsets are served from `computeHistoricalProjection` (a replay of the
 * config that actually stood at each point in time) rather than a forward simulation —
 * see that function's docs. The forward simulation itself always runs from period 1
 * (today) up through the end of the selected window when the window reaches into the
 * future, since later periods depend on carried-forward balances and amortization
 * progress; only the final 12 periods of the combined past+future timeline are returned.
 */
export async function runScenarioAgainstBase(
  scenario: Scenario | undefined,
  monthOffset = 0,
): Promise<ScenarioRunResult> {
  // A prepayment repeating yearly becomes one event per year from here on.
  if (scenario) scenario = { ...scenario, events: expandRepeatingEvents(scenario.events) };
  const historical = await computeHistoricalProjection();
  const horizonStart = IsoDate.fromString(await horizonStartToday());
  const minMonthOffset = historical.projected.length > 0 ? -historical.projected.length : 0;
  const clampedMonthOffset = Math.min(Math.max(Math.trunc(monthOffset), minMonthOffset), MAX_TIMELINE_MONTH_OFFSET);
  const windowEndMonths = Math.max(clampedMonthOffset, 0) + HORIZON_MONTHS;
  // The forward run also covers the scenario's events (and a year after the last one) so
  // the warnings below see their whole effect, not just the window shown.
  const lastEventMonths = Math.max(
    0,
    ...(scenario?.events ?? []).map((e) => {
      const end = e.payload.type === "income_change" || e.payload.type === "expense_change" ? (e.payload.endDate ?? e.date) : e.date;
      return simulationPeriodsElapsedBefore(horizonStart, end) + 12;
    }),
  );
  const totalMonths = Math.max(windowEndMonths, Math.min(Math.max(lastEventMonths, 24), MAX_ALERT_MONTHS));

  const { loans, incomes, expenses, transfers, currency, activeAccounts, activeAccountIds } = await loadSimulationInputs();
  const loanIds = new Set(loans.map((l) => l.id));
  const incomeIds = new Set(incomes.map((i) => i.id));
  const expenseIds = new Set(expenses.map((e) => e.id));

  /**
   * A loan's schedule under `rawEvents`: every rate change on it (each from its own date
   * until the next) and every prepayment on it, in date order, each working on what the
   * previous left. Cached per events list, since the debt payments, the prepayments' cash
   * and their effects all need it.
   */
  const planCache = new WeakMap<readonly SimulationEvent[], Map<string, PrepaymentsResult>>();
  const loanPlan = (loan: Loan, rawEvents: readonly SimulationEvent[]): PrepaymentsResult => {
    let byLoan = planCache.get(rawEvents);
    if (!byLoan) planCache.set(rawEvents, (byLoan = new Map()));
    const cached = byLoan.get(loan.id);
    if (cached) return cached;
    const loanPeriodOffset = loanPeriodOffsetAtHorizonStart(horizonStart, loan);
    const periodOf = (date: IsoDate) => loanPeriodOffset + simulationPeriodsElapsedBefore(horizonStart, date);
    const indexRateOverride: IndexRateOverride[] = rawEvents.flatMap((e) =>
      e.payload.type === "rate_change" && e.payload.loanId === loan.id
        ? [{ index: e.payload.index, fromPeriod: periodOf(e.date) + 1, newAnnualValue: e.payload.newAnnualValue }]
        : [],
    );
    const prepayments = rawEvents.flatMap((e) =>
      e.payload.type === "prepayment" && e.payload.loanId === loan.id && activeAccountIds.has(e.payload.sourceAccountId)
        ? [{ id: e.id, periodsElapsed: periodOf(e.date), amount: e.payload.amount, strategy: e.payload.strategy }]
        : [],
    );
    const plan = computeLoanPrepayments(loan, prepayments, indexRateOverride.length > 0 ? indexRateOverride : undefined);
    byLoan.set(loan.id, plan);
    return plan;
  };

  /**
   * Builds each loan's debt-service schedule for this run, re-indexed onto the
   * simulation's own period numbering (see alignLoanScheduleToSimulation — a loan
   * almost never originates exactly on HORIZON_START, so its schedule has to be
   * shifted by however many of its own periods had already elapsed by then). If
   * `rawEvents` (the scenario's own un-normalized events — see normalizeEventMoney)
   * contains a "prepayment" targeting a loan, that loan's remaining schedule is
   * recomputed (smaller payments or a shorter term, per each event's strategy), every
   * prepayment in date order on top of the previous ones — see loanPlan.
   */
  const buildDebtPayments = async (
    rawEvents: SimulationEvent[],
  ): Promise<{
    payments: SimulationDebtPayment[];
    outstandingByPeriod: Map<number, Money>;
    outstandingByLoanAndPeriod: Map<string, Map<number, Money>>;
  }> => {
    const debtPayments: SimulationDebtPayment[] = [];
    const outstandingByPeriod = new Map<number, Money>();
    const outstandingByLoanAndPeriod = new Map<string, Map<number, Money>>();
    for (const loan of loans) {
      if (!activeAccountIds.has(loan.sourceAccountId)) continue;
      try {
        const loanPeriodOffset = loanPeriodOffsetAtHorizonStart(horizonStart, loan);
        const fullLoanSchedule = loanPlan(loan, rawEvents).schedule;
        const schedule = alignLoanScheduleToSimulation(fullLoanSchedule, loanPeriodOffset, totalMonths);
        const outstandingByPeriodForLoan = new Map<number, Money>();
        for (const entry of schedule) {
          debtPayments.push({
            accountId: loan.sourceAccountId,
            period: entry.period,
            amount: await convertMoneyToCurrency(entry.totalCashOutflow, currency),
            ratePercent: Number(entry.rate.toString()) * 100,
            loanId: loan.id,
          });
          const closingPrincipal = await convertMoneyToCurrency(entry.closingPrincipal, currency);
          outstandingByPeriod.set(entry.period, (outstandingByPeriod.get(entry.period) ?? Money.zero(currency)).add(closingPrincipal));
          outstandingByPeriodForLoan.set(entry.period, closingPrincipal);
        }
        outstandingByLoanAndPeriod.set(loan.id, outstandingByPeriodForLoan);
      } catch (error) {
        if (!(error instanceof MissingRateDataError)) throw error;
      }
    }
    return { payments: debtPayments, outstandingByPeriod, outstandingByLoanAndPeriod };
  };
  const baseDebtPayments = await buildDebtPayments([]);

  const incomeItems = await buildSimulationIncomeItems(incomes, activeAccountIds, currency);
  const expenseItems = await buildSimulationExpenseItems(expenses, activeAccountIds, currency);
  const transferItems = await buildSimulationTransferItems(transfers, activeAccountIds, currency);
  const baseAccounts = await buildSimulationAccounts(activeAccounts, currency);

  async function normalizeEventMoney(event: SimulationEvent, allEvents: readonly SimulationEvent[]): Promise<SimulationEvent> {
    const payload = event.payload;
    switch (payload.type) {
      case "balance_override":
        return {
          ...event,
          payload: { ...payload, newBalance: await convertMoneyToCurrency(payload.newBalance, currency) },
        };
      case "income_change":
        return {
          ...event,
          payload: { ...payload, newAmount: await convertMoneyToCurrency(payload.newAmount, currency) },
        };
      case "expense_change":
        return {
          ...event,
          payload: { ...payload, newAmount: await convertMoneyToCurrency(payload.newAmount, currency) },
        };
      case "one_time_income":
        return {
          ...event,
          payload: { ...payload, amount: await convertMoneyToCurrency(payload.amount, currency) },
        };
      case "account_transfer":
        return {
          ...event,
          payload: {
            ...payload,
            amount: await convertMoneyToCurrency(payload.amount, currency),
            creditedAmount: await convertMoneyToCurrency(payload.creditedAmount, currency),
          },
        };
      case "prepayment": {
        // payload.amount is stored as the PRINCIPAL the user wants to pay down; the
        // actual one-time cash outflow (fed to the engine's account cash flow) also
        // includes the loan's own prepayment penalty, if any.
        const loan = loans.find((l) => l.id === payload.loanId);
        if (!loan) {
          return { ...event, payload: { ...payload, amount: await convertMoneyToCurrency(payload.amount, currency) } };
        }
        let cash = Money.zero(payload.amount.currency);
        try {
          cash = loanPlan(loan, allEvents).applied.find((a) => a.id === event.id)?.result.totalCashOutflow ?? cash;
        } catch (error) {
          if (!(error instanceof MissingRateDataError)) throw error;
        }
        return { ...event, payload: { ...payload, amount: await convertMoneyToCurrency(cash, currency) } };
      }
      case "one_time_expense":
        return {
          ...event,
          payload: { ...payload, amount: await convertMoneyToCurrency(payload.amount, currency) },
        };
      case "rate_change":
        return event;
      default: {
        const exhaustive: never = payload;
        return { ...event, payload: exhaustive };
      }
    }
  }

  const isValidEvent = (event: SimulationEvent): boolean => {
    switch (event.payload.type) {
      case "balance_override":
      case "one_time_income":
      case "one_time_expense":
        return activeAccountIds.has(event.payload.accountId);
      case "account_transfer":
        return activeAccountIds.has(event.payload.fromAccountId) && activeAccountIds.has(event.payload.toAccountId);
      case "prepayment":
        return loanIds.has(event.payload.loanId) && activeAccountIds.has(event.payload.sourceAccountId);
      case "income_change":
        return incomeIds.has(event.payload.incomeId);
      case "expense_change":
        return expenseIds.has(event.payload.expenseId);
      case "rate_change":
        return loanIds.has(event.payload.loanId);
      default:
        return false;
    }
  };

  const runOnce = (
    events: SimulationEvent[],
    debtPaymentsForRun: {
      payments: SimulationDebtPayment[];
      outstandingByPeriod: Map<number, Money>;
      outstandingByLoanAndPeriod: Map<string, Map<number, Money>>;
    },
  ): { fullProjection: SimulationProjectionPoint[]; impact: ScenarioLiquidityImpact } => {
    if (activeAccounts.length === 0) {
      const zero = Money.zero(currency).toDecimalString();
      return { fullProjection: [], impact: { availableLiquidityNow: zero, projectedMinimumLiquidity: zero } };
    }
    const snapshots = runSimulation({
      currency,
      accounts: baseAccounts,
      incomeItems,
      expenseItems,
      transferItems,
      debtPayments: debtPaymentsForRun.payments,
      events: events.filter(isValidEvent),
      horizonStart,
      periodFrequency: "monthly",
      numberOfPeriods: totalMonths,
    });
    const liquiditySnapshots = toLiquiditySnapshots(snapshots);
    // Every simulated period is mapped (not just the requested window) — the caller
    // stitches this onto the historical replay and slices out whichever 12-month window
    // was requested, which may land anywhere across the combined past+future timeline.
    const fullProjection = snapshots.map((snap, index) => ({
      month: snap.period,
      monthInYear: index + 1,
      date: snap.date.toString(),
      totalLiquidity: totalLiquidity(currency, liquiditySnapshots[index]!).toDecimalString(),
      totalIncome: snap.totalIncome.toDecimalString(),
      incomeComponents: snap.incomeBreakdown.map((c) => ({ itemId: c.itemId, accountId: c.accountId, amount: c.amount.toDecimalString() })),
      totalExpenses: snap.totalExpenses.toDecimalString(),
      expenseComponents: snap.expenseBreakdown.map((c) => ({ itemId: c.itemId, accountId: c.accountId, amount: c.amount.toDecimalString() })),
      totalDebtService: snap.totalDebtService.toDecimalString(),
      debtComponents: snap.debtBreakdown.map((c) => ({
        loanId: c.loanId,
        accountId: c.accountId,
        amount: c.amount.toDecimalString(),
        outstanding: (debtPaymentsForRun.outstandingByLoanAndPeriod.get(c.loanId)?.get(snap.period) ?? Money.zero(currency)).toDecimalString(),
      })),
      totalOutstandingDebt: (debtPaymentsForRun.outstandingByPeriod.get(snap.period) ?? Money.zero(currency)).toDecimalString(),
      ...(snap.debtServiceRatePercent !== undefined ? { debtServiceRatePercent: snap.debtServiceRatePercent } : {}),
      ...(snap.totalIncome.isPositive()
        ? { effortRatePercent: computeEffortRate(snap.totalDebtService, snap.totalIncome).toString() }
        : {}),
      accountBalances: snap.accounts.map((a) => ({ accountId: a.accountId, balance: a.balance.toDecimalString() })),
    }));
    // Impact figures always reflect the forward run's own 12-month window (today onward)
    // regardless of which past/future window is being displayed on the chart.
    const windowLiquiditySnapshots = liquiditySnapshots.slice(windowEndMonths - HORIZON_MONTHS, windowEndMonths);
    const firstEverSnapshot: PeriodLiquiditySnapshot = {
      period: snapshots[0]!.period,
      date: snapshots[0]!.date,
      accounts: snapshots[0]!.accounts.map((a) => ({ accountId: a.accountId, balance: a.balance, minimumReserve: a.minimumReserve })),
    };
    const impact: ScenarioLiquidityImpact = {
      // "Now" always reflects period 1 (today), regardless of which window is being viewed.
      availableLiquidityNow: availableLiquidity(currency, firstEverSnapshot).toDecimalString(),
      projectedMinimumLiquidity: minimumLiquidity(currency, windowLiquiditySnapshots).toDecimalString(),
    };
    return { fullProjection, impact };
  };

  /** Each prepayment event's effect on its loan, with the scenario's rate changes. */
  const prepaymentEffectsFor = (rawEvents: SimulationEvent[]): ScenarioPrepaymentEffect[] => {
    const effects: ScenarioPrepaymentEffect[] = [];
    for (const e of rawEvents) {
      if (e.payload.type !== "prepayment" || !isValidEvent(e)) continue;
      const payload = e.payload;
      const loan = loans.find((l) => l.id === payload.loanId)!;
      const base = { eventId: e.id, loanId: loan.id, date: e.date.toString(), strategy: payload.strategy };
      try {
        const applied = loanPlan(loan, rawEvents).applied.find((a) => a.id === e.id);
        effects.push(applied ? { ...base, applied: true, effect: summarizePrepayment(applied.result, applied.localPeriodsElapsed) } : { ...base, applied: false });
      } catch (error) {
        if (!(error instanceof MissingRateDataError)) throw error;
        effects.push({ ...base, applied: true });
      }
    }
    return effects.sort((a, b) => a.date.localeCompare(b.date));
  };

  const base = runOnce([], baseDebtPayments);
  const normalizedScenarioEvents = scenario ? await Promise.all(scenario.events.map((e) => normalizeEventMoney(e, scenario.events))) : undefined;
  const scenarioDebtPayments = scenario ? await buildDebtPayments(scenario.events) : baseDebtPayments;
  const scenarioRun = normalizedScenarioEvents ? runOnce(normalizedScenarioEvents, scenarioDebtPayments) : base;
  // The same scenario without its prepayments: the liquidity they cost, month by month.
  const prepaymentEffects = scenario ? prepaymentEffectsFor(scenario.events) : [];
  const eventsWithoutPrepayments = scenario?.events.filter((e) => e.payload.type !== "prepayment");
  const withoutPrepaymentsRun =
    scenario && normalizedScenarioEvents && prepaymentEffects.length > 0 && eventsWithoutPrepayments
      ? runOnce(
          normalizedScenarioEvents.filter((e) => e.payload.type !== "prepayment"),
          await buildDebtPayments(eventsWithoutPrepayments),
        )
      : undefined;

  // Stitch the historical replay (dates before today, identical for base/scenario since
  // scenario events aren't replayed retroactively) onto each forward run, then slice out
  // the requested 12-month window — which may land entirely in the past, straddle today,
  // or be entirely in the future, symmetrically with the existing forward-only behavior.
  const windowStartIndex = historical.projected.length + clampedMonthOffset;
  // Emergency fund from today's outgoings (the base run's next 12 months, averaged), and
  // warnings over the whole forward run of what's shown (the scenario, or the base).
  const fundMonths = await getEmergencyFundMonths();
  const nextYear = base.fullProjection.slice(0, HORIZON_MONTHS);
  const monthlyOutgoings =
    nextYear.length > 0
      ? nextYear.reduce((sum, p) => sum + Number(p.totalExpenses) + Number(p.totalDebtService), 0) / nextYear.length
      : 0;
  const emergencyFund =
    fundMonths > 0 && monthlyOutgoings > 0
      ? { months: fundMonths, amount: Money.fromDecimalString((monthlyOutgoings * fundMonths).toFixed(2), currency) }
      : undefined;
  const alerts = findLiquidityAlerts(
    scenarioRun.fullProjection.map((p) => ({
      date: p.date,
      totalLiquidity: Number(p.totalLiquidity),
      accounts: p.accountBalances.map((a) => ({ accountId: a.accountId, balance: Number(a.balance) })),
    })),
    emergencyFund ? Number(emergencyFund.amount.toDecimalString()) : undefined,
  );

  // Net worth: liquidity plus the assets' value that month, minus what's owed.
  const assetsAt = await assetsValuer(currency);
  const hasAssets = (await listAssets()).length > 0;
  const reindex = (points: SimulationProjectionPoint[]): SimulationProjectionPoint[] =>
    points.map((p, i) => {
      const assets = assetsAt(p.date);
      const netWorth = Money.fromDecimalString(p.totalLiquidity, currency).add(assets).sub(Money.fromDecimalString(p.totalOutstandingDebt, currency));
      return { ...p, month: i + 1, monthInYear: i + 1, assetsValue: assets.toDecimalString(), netWorth: netWorth.toDecimalString() };
    });
  const baseProjection = reindex([...historical.projected, ...base.fullProjection].slice(windowStartIndex, windowStartIndex + HORIZON_MONTHS));
  // No scenario selected — reuse the very same array (not just equal content) so the UI's
  // `scenario !== base` reference check still correctly collapses to a single column.
  const scenarioProjection =
    scenarioRun === base
      ? baseProjection
      : reindex([...historical.projected, ...scenarioRun.fullProjection].slice(windowStartIndex, windowStartIndex + HORIZON_MONTHS));

  // Each period on the (base or scenario) projection now carries its own effortRatePercent
  // (see the map building `fullProjection` above) — the displayed year's default is that
  // of the window's first period, and the UI updates it live as the user hovers other months.
  const activeProjection = scenarioProjection.length > 0 ? scenarioProjection : baseProjection;
  const effortRatePercent = activeProjection[0]?.effortRatePercent;

  const windowStartDate = baseProjection[0]?.date ?? horizonStart.toString();
  const windowEndDate = baseProjection[baseProjection.length - 1]?.date ?? horizonStart.toString();
  const actualLiquidity = historical.actual.filter((a) => a.date >= windowStartDate && a.date <= windowEndDate);

  return {
    currency,
    accountIds: activeAccounts.map((a) => a.id),
    monthOffset: clampedMonthOffset,
    minMonthOffset,
    windowStartDate,
    windowEndDate,
    baseProjection,
    scenarioProjection,
    actualLiquidity,
    baseImpact: base.impact,
    scenarioImpact: scenarioRun.impact,
    effortRatePercent,
    ...(withoutPrepaymentsRun
      ? {
          withoutPrepaymentsProjection: reindex(
            [...historical.projected, ...withoutPrepaymentsRun.fullProjection].slice(windowStartIndex, windowStartIndex + HORIZON_MONTHS),
          ),
        }
      : {}),
    prepaymentEffects,
    hasAssets,
    ...(emergencyFund ? { emergencyFund: { months: emergencyFund.months, amount: emergencyFund.amount.toDecimalString() } } : {}),
    alerts,
  };
}
