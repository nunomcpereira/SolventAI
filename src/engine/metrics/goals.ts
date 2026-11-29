/**
 * A money goal and how far along it is: have a level of liquidity or net worth (growing
 * towards the target), or bring debt down to a level (falling towards it). The pace is
 * what moves the figure in a month — real savings for liquidity, principal paid for
 * debt, both for net worth — and gives the expected month the target is reached; a
 * target date gives what's needed per month to make it. Plain numbers in one currency.
 */
export type GoalKind = "liquidity" | "net_worth" | "debt";
export const GOAL_KINDS: readonly GoalKind[] = ["liquidity", "net_worth", "debt"];

export interface GoalInput {
  kind: GoalKind;
  target: number;
  current: number;
  /** How much the figure moves towards the target in a month (savings, or debt paid off). */
  pacePerMonth: number;
  /** "YYYY-MM-DD". */
  today: string;
  targetDate?: string;
  /** Where the figure stood when the goal was set, for the progress bar. */
  startValue?: number;
}

export interface GoalProgress {
  reached: boolean;
  /** 0–1, from the start value (or zero / the current debt) to the target. */
  progress: number;
  /** Still to go (always ≥ 0). */
  remaining: number;
  /** Months at the current pace, when the pace moves towards the target. */
  monthsToGo?: number;
  /** Expected "YYYY-MM" at the current pace. */
  expectedMonth?: string;
  /** Needed per month to reach it by the target date (when there is one and it's ahead). */
  requiredPerMonth?: number;
  /** Whether the current pace reaches it by the target date. */
  onTrack?: boolean;
}

function addMonths(today: string, months: number): string {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7)) - 1 + months;
  return `${y + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}`;
}

function monthsBetween(from: string, to: string): number {
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  return days / (365.25 / 12);
}

export function goalProgress(g: GoalInput): GoalProgress {
  const falling = g.kind === "debt";
  const remaining = Math.max(0, falling ? g.current - g.target : g.target - g.current);
  const reached = remaining === 0;
  const start = g.startValue ?? (falling ? Math.max(g.current, g.target) : Math.min(0, g.current));
  const span = falling ? start - g.target : g.target - start;
  const done = falling ? start - g.current : g.current - start;
  const progress = reached ? 1 : span > 0 ? Math.min(1, Math.max(0, done / span)) : 0;
  const out: GoalProgress = { reached, progress, remaining };
  if (reached) return out;
  if (g.pacePerMonth > 0) {
    const monthsToGo = Math.ceil(remaining / g.pacePerMonth);
    out.monthsToGo = monthsToGo;
    out.expectedMonth = addMonths(g.today, monthsToGo);
  }
  if (g.targetDate && g.targetDate > g.today) {
    const months = monthsBetween(g.today, g.targetDate);
    out.requiredPerMonth = remaining / Math.max(months, 1 / 30);
    out.onTrack = g.pacePerMonth >= out.requiredPerMonth;
  } else if (g.targetDate) {
    out.onTrack = false;
  }
  return out;
}
