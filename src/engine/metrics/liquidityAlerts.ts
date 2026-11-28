/**
 * Warnings over a projection: when total liquidity drops below the emergency fund (the
 * first stretch of months, and its lowest point), and the first month each account goes
 * negative (with its lowest balance). Plain numbers in one currency.
 */
export interface AlertPoint {
  date: string;
  totalLiquidity: number;
  accounts: { accountId: string; balance: number }[];
}

export interface LiquidityAlerts {
  belowFund?: { from: string; to: string; lowest: number; lowestDate: string };
  negativeAccounts: { accountId: string; from: string; lowest: number; lowestDate: string }[];
}

export function findLiquidityAlerts(points: readonly AlertPoint[], fund?: number): LiquidityAlerts {
  let belowFund: LiquidityAlerts["belowFund"];
  if (fund !== undefined && fund > 0) {
    const start = points.findIndex((p) => p.totalLiquidity < fund);
    if (start >= 0) {
      let end = start;
      while (end + 1 < points.length && points[end + 1]!.totalLiquidity < fund) end++;
      const stretch = points.slice(start, end + 1);
      const low = stretch.reduce((a, b) => (b.totalLiquidity < a.totalLiquidity ? b : a));
      belowFund = { from: points[start]!.date, to: points[end]!.date, lowest: low.totalLiquidity, lowestDate: low.date };
    }
  }
  const byAccount = new Map<string, { from: string; lowest: number; lowestDate: string }>();
  for (const p of points) {
    for (const a of p.accounts) {
      if (a.balance >= 0) continue;
      const seen = byAccount.get(a.accountId);
      if (!seen) byAccount.set(a.accountId, { from: p.date, lowest: a.balance, lowestDate: p.date });
      else if (a.balance < seen.lowest) byAccount.set(a.accountId, { ...seen, lowest: a.balance, lowestDate: p.date });
    }
  }
  return {
    ...(belowFund ? { belowFund } : {}),
    negativeAccounts: [...byAccount.entries()].map(([accountId, v]) => ({ accountId, ...v })),
  };
}
