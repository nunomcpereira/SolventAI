import { describe, expect, it } from "vitest";
import { assetValueAt, type Asset } from "./assetValue.js";
import { IsoDate } from "../dates/isoDate.js";
import { Money } from "../money/money.js";

const asset = (over: Partial<Asset> = {}): Asset => ({
  id: "a",
  name: "Home",
  kind: "home",
  value: Money.fromDecimalString("200000", "EUR"),
  valuedAt: IsoDate.fromString("2026-01-01"),
  annualChangeRate: 0.05,
  ...over,
});

describe("assetValueAt", () => {
  it("compounds the yearly rate forward and backward", () => {
    expect(assetValueAt(asset(), IsoDate.fromString("2028-01-01")).toDecimalString()).toBe("220500.00");
    expect(assetValueAt(asset(), IsoDate.fromString("2025-01-01")).toDecimalString()).toBe("190476.19");
  });

  it("depreciates a car", () => {
    const car = asset({ kind: "vehicle", value: Money.fromDecimalString("30000", "EUR"), annualChangeRate: -0.15 });
    expect(assetValueAt(car, IsoDate.fromString("2027-01-01")).toDecimalString()).toBe("25500.00");
  });

  it("is worth nothing before it was bought", () => {
    const a = asset({ acquiredOn: IsoDate.fromString("2026-01-01") });
    expect(assetValueAt(a, IsoDate.fromString("2025-12-31")).isZero()).toBe(true);
    expect(assetValueAt(a, IsoDate.fromString("2026-01-01")).toDecimalString()).toBe("200000.00");
  });
});
