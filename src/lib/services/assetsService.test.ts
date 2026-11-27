import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env["SOLVENT_DB_PATH"] = ":memory:";
});
vi.mock("server-only", () => ({}));
vi.mock("./seed.js", () => ({ ensureSeeded: async () => {} }));

import { createAsset, updateAsset, deleteAsset, listAssets, assetsValuer, AssetInputError } from "./assetsService.js";

const home = { name: "Home", kind: "home", value: "250 000,00", currency: "EUR", valuedAt: "2026-01-01", annualChangePercent: "4" };

describe("assetsService", () => {
  it("saves, values over time, updates and deletes an asset", async () => {
    const created = await createAsset(home);
    expect(created.value.toDecimalString()).toBe("250000.00");
    expect(created.annualChangeRate).toBeCloseTo(0.04, 10);

    const valueAt = await assetsValuer("EUR");
    expect(valueAt("2027-01-01").toDecimalString()).toBe("260000.00");

    await createAsset({ ...home, name: "Car", kind: "vehicle", value: "20000", annualChangePercent: "-15", acquiredOn: "2026-06-01" });
    const valueAt2 = await assetsValuer("EUR");
    expect(valueAt2("2026-01-01").toDecimalString()).toBe("250000.00");
    expect(Number(valueAt2("2027-01-01").toDecimalString())).toBeCloseTo(260000 + 17000, 0);

    await updateAsset(created.id, { ...home, value: "300000" });
    expect((await listAssets()).find((a) => a.id === created.id)!.value.toDecimalString()).toBe("300000.00");

    await deleteAsset(created.id);
    expect((await listAssets()).map((a) => a.name)).toEqual(["Car"]);
  });

  it("rejects bad input", async () => {
    await expect(createAsset({ ...home, name: " " })).rejects.toMatchObject({ code: "name" });
    await expect(createAsset({ ...home, value: "abc" })).rejects.toBeInstanceOf(AssetInputError);
    await expect(createAsset({ ...home, annualChangePercent: "-150" })).rejects.toMatchObject({ code: "rate" });
    await expect(createAsset({ ...home, valuedAt: "nope" })).rejects.toMatchObject({ code: "date" });
  });
});
