import "server-only";
import { randomUUID } from "node:crypto";
import { getDb, appTodayIso } from "./db.js";
import { loadSimulationInputs, buildSimulationAccounts } from "./simulationBuilders.js";
import { getLoanSchedule, periodsElapsedBefore, MissingRateDataError } from "./loanService.js";
import { convertMoneyToCurrency } from "./exchangeRateService.js";
import { assetsValuer } from "./assetsService.js";
import { getActualMonthlySavings } from "./bankImportService.js";
import { GOAL_KINDS, goalProgress, type GoalKind, type GoalProgress } from "../../engine/metrics/goals.js";
import { IsoDate } from "../../engine/dates/isoDate.js";
import { Money, sumMoney } from "../../engine/money/money.js";

export interface Goal {
  id: string;
  name: string;
  kind: GoalKind;
  target: Money;
  targetDate?: string;
  /** The goal's figure when it was set. */
  start: Money;
  createdAt: string;
}

export interface GoalWithProgress extends Goal {
  current: Money;
  /** What moves the figure towards the target in a month. */
  pacePerMonth: Money;
  progress: GoalProgress;
}

export class GoalInputError extends Error {
  constructor(public readonly code: "name" | "kind" | "target" | "date") {
    super(`Invalid goal ${code}`);
    this.name = "GoalInputError";
  }
}

interface GoalRow {
  id: string;
  name: string;
  kind: string;
  target_minor_units: string;
  currency: string;
  target_date: string | null;
  start_minor_units: string;
  created_at: string;
}

const toGoal = (r: GoalRow): Goal => ({
  id: r.id,
  name: r.name,
  kind: (GOAL_KINDS as readonly string[]).includes(r.kind) ? (r.kind as GoalKind) : "liquidity",
  target: Money.fromMinorUnits(BigInt(r.target_minor_units), r.currency),
  ...(r.target_date ? { targetDate: r.target_date } : {}),
  start: Money.fromMinorUnits(BigInt(r.start_minor_units), r.currency),
  createdAt: r.created_at,
});

export interface CurrentFigures {
  currency: string;
  today: string;
  liquidity: Money;
  debt: Money;
  assets: Money;
  netWorth: Money;
  /** Real monthly savings (imported movements), else 0. */
  savingsPerMonth: Money;
  /** Loan principal paid off per month over the next 12 instalments. */
  principalPerMonth: Money;
}

/** Today's liquidity, debt, assets and net worth, and the paces that move them — as the dashboard reads them. */
export async function currentFigures(): Promise<CurrentFigures> {
  const { loans, currency, activeAccounts } = await loadSimulationInputs();
  const today = await appTodayIso();
  const todayDate = IsoDate.fromString(today);
  const liquidity = sumMoney(currency, (await buildSimulationAccounts(activeAccounts, currency)).map((a) => a.initialBalance));
  let debt = Money.zero(currency);
  let principal12 = Money.zero(currency);
  for (const loan of loans) {
    try {
      const schedule = getLoanSchedule(loan);
      const from = periodsElapsedBefore(loan, todayDate);
      const entry = schedule[from];
      if (entry) debt = debt.add(await convertMoneyToCurrency(entry.openingPrincipal, currency));
      for (const e of schedule.slice(from, from + 12)) principal12 = principal12.add(await convertMoneyToCurrency(e.principal, currency));
    } catch (error) {
      if (!(error instanceof MissingRateDataError)) throw error;
    }
  }
  const assets = (await assetsValuer(currency))(today);
  const savings = await getActualMonthlySavings();
  return {
    currency,
    today,
    liquidity,
    debt,
    assets,
    netWorth: liquidity.add(assets).sub(debt),
    savingsPerMonth: savings && savings.average.isPositive() ? savings.average : Money.zero(currency),
    principalPerMonth: Money.fromDecimalString((Number(principal12.toDecimalString()) / 12).toFixed(2), currency),
  };
}

function figureFor(kind: GoalKind, f: CurrentFigures): { current: Money; pace: Money } {
  if (kind === "debt") return { current: f.debt, pace: f.principalPerMonth };
  if (kind === "net_worth") return { current: f.netWorth, pace: f.savingsPerMonth.add(f.principalPerMonth) };
  return { current: f.liquidity, pace: f.savingsPerMonth };
}

export async function listGoals(figures?: CurrentFigures): Promise<GoalWithProgress[]> {
  const rows = (await getDb()).prepare("SELECT * FROM goals ORDER BY created_at, id").all() as unknown as GoalRow[];
  if (rows.length === 0) return [];
  const f = figures ?? (await currentFigures());
  const num = (m: Money) => Number(m.toDecimalString());
  return rows.map(toGoal).map((g) => {
    const { current, pace } = figureFor(g.kind, f);
    return {
      ...g,
      current,
      pacePerMonth: pace,
      progress: goalProgress({
        kind: g.kind,
        target: num(g.target),
        current: num(current),
        pacePerMonth: num(pace),
        today: f.today,
        startValue: num(g.start),
        ...(g.targetDate ? { targetDate: g.targetDate } : {}),
      }),
    };
  });
}

export async function createGoal(input: { name: string; kind: string; target: string; targetDate?: string }): Promise<Goal> {
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new GoalInputError("name");
  if (!(GOAL_KINDS as readonly string[]).includes(input.kind)) throw new GoalInputError("kind");
  const kind = input.kind as GoalKind;
  const raw = input.target.replace(/\s+/g, "").replace(",", ".");
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(raw)) throw new GoalInputError("target");
  const targetDate = input.targetDate?.trim() || undefined;
  if (targetDate) {
    try {
      IsoDate.fromString(targetDate);
    } catch {
      throw new GoalInputError("date");
    }
  }
  const f = await currentFigures();
  const goal: Goal = {
    id: randomUUID(),
    name,
    kind,
    target: Money.fromDecimalString(raw, f.currency),
    ...(targetDate ? { targetDate } : {}),
    start: figureFor(kind, f).current,
    createdAt: new Date().toISOString(),
  };
  (await getDb())
    .prepare("INSERT INTO goals (id, name, kind, target_minor_units, currency, target_date, start_minor_units, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(goal.id, goal.name, goal.kind, goal.target.minorUnits.toString(), f.currency, goal.targetDate ?? null, goal.start.minorUnits.toString(), goal.createdAt);
  return goal;
}

export async function deleteGoal(id: string): Promise<void> {
  (await getDb()).prepare("DELETE FROM goals WHERE id = ?").run(id);
}
