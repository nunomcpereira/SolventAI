import { describe, expect, it } from "vitest";
import { goalProgress } from "./goals.js";

describe("goalProgress", () => {
  it("projects when a liquidity goal is reached at the current pace", () => {
    const p = goalProgress({ kind: "liquidity", target: 30000, current: 18000, pacePerMonth: 3000, today: "2026-11-29" });
    expect(p).toMatchObject({ reached: false, remaining: 12000, monthsToGo: 4, expectedMonth: "2027-03" });
    expect(p.progress).toBeCloseTo(0.6, 6);
  });

  it("says what's needed per month for a target date, and whether the pace makes it", () => {
    const p = goalProgress({ kind: "liquidity", target: 30000, current: 18000, pacePerMonth: 1000, today: "2026-11-29", targetDate: "2027-05-29" });
    expect(p.requiredPerMonth).toBeCloseTo(12000 / (181 / (365.25 / 12)), 6);
    expect(p.onTrack).toBe(false);
  });

  it("counts debt down towards the target", () => {
    const p = goalProgress({ kind: "debt", target: 100000, current: 190000, pacePerMonth: 500, today: "2026-11-29", startValue: 200000 });
    expect(p).toMatchObject({ remaining: 90000, monthsToGo: 180, expectedMonth: "2041-11" });
    expect(p.progress).toBeCloseTo(0.1, 6);
  });

  it("is done when the target is met, and gives no date without a pace", () => {
    expect(goalProgress({ kind: "net_worth", target: 100, current: 150, pacePerMonth: 0, today: "2026-11-29" })).toMatchObject({ reached: true, progress: 1, remaining: 0 });
    const p = goalProgress({ kind: "net_worth", target: 1000, current: 0, pacePerMonth: -10, today: "2026-11-29" });
    expect(p.monthsToGo).toBeUndefined();
  });
});
