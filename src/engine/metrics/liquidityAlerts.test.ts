import { describe, expect, it } from "vitest";
import { findLiquidityAlerts, type AlertPoint } from "./liquidityAlerts.js";

const p = (date: string, total: number, a = total): AlertPoint => ({ date, totalLiquidity: total, accounts: [{ accountId: "a", balance: a }] });

describe("findLiquidityAlerts", () => {
  it("finds the first stretch below the emergency fund and its lowest point", () => {
    const r = findLiquidityAlerts([p("2027-01", 30000), p("2027-02", 15000), p("2027-03", 9000), p("2027-04", 12000), p("2027-05", 25000), p("2027-06", 5000)], 20000);
    expect(r.belowFund).toEqual({ from: "2027-02", to: "2027-04", lowest: 9000, lowestDate: "2027-03" });
  });

  it("finds when each account first goes negative", () => {
    const r = findLiquidityAlerts([p("2027-01", 50000, 100), p("2027-02", 48000, -2900), p("2027-03", 47000, -3100), p("2027-04", 49000, 50)]);
    expect(r.belowFund).toBeUndefined();
    expect(r.negativeAccounts).toEqual([{ accountId: "a", from: "2027-02", lowest: -3100, lowestDate: "2027-03" }]);
  });

  it("stays quiet without a fund or a negative balance", () => {
    expect(findLiquidityAlerts([p("2027-01", 100)])).toEqual({ negativeAccounts: [] });
  });
});
