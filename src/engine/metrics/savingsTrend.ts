import { Money } from "../money/money.js";
import { type CurrencyCode } from "../money/currency.js";
import { type IsoDate } from "../dates/isoDate.js";

export interface BalanceCheckpoint {
  date: IsoDate;
  balance: Money;
}

export interface SavingsTrend {
  anchor: BalanceCheckpoint;
  /** The fitted savings rate, per average month (365.25 / 12 days). */
  averageMonthlySavings: Money;
  /** Balance the trend predicts at `date`: the anchor plus the rate times the days elapsed
   * since it. Dates before the anchor extrapolate backwards. */
  valueAt(date: IsoDate): Money;
}

const DAYS_PER_MONTH = 365.25 / 12;

/**
 * Derives a savings trend from real balance checkpoints: the least-squares line through
 * (date, balance), anchored on the latest checkpoint. Every day counts the same, so a
 * jump between two checkpoints a day apart (say, the salary landing in between) moves the
 * rate only as much as one day's worth — averaging each interval's own rate instead made
 * such short intervals dominate (a 1-day +940 read as +28 000 a month).
 * Returns undefined with fewer than two distinct dates.
 */
export function computeSavingsTrend(currency: CurrencyCode, checkpoints: BalanceCheckpoint[]): SavingsTrend | undefined {
  const sorted = [...checkpoints].sort((a, b) => a.date.compare(b.date));
  if (sorted.length < 2) return undefined;
  const first = sorted[0]!.date;
  const xs = sorted.map((c) => first.daysUntil(c.date));
  if (new Set(xs).size < 2) return undefined;
  const ys = sorted.map((c) => Number(c.balance.minorUnits));
  const n = xs.length;
  const mx = xs.reduce((s, x) => s + x, 0) / n;
  const my = ys.reduce((s, y) => s + y, 0) / n;
  const sxx = xs.reduce((s, x) => s + (x - mx) ** 2, 0);
  const perDay = xs.reduce((s, x, i) => s + (x - mx) * (ys[i]! - my), 0) / sxx;
  const money = (minor: number) => Money.fromMinorUnits(BigInt(Math.round(minor)), currency);
  const anchor = sorted[sorted.length - 1]!;
  return {
    anchor,
    averageMonthlySavings: money(perDay * DAYS_PER_MONTH),
    valueAt(date: IsoDate): Money {
      return anchor.balance.add(money(perDay * anchor.date.daysUntil(date)));
    },
  };
}
