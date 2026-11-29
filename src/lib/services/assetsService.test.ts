import { afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env["SOLVENT_DB_PATH"] = ":memory:";
});
vi.mock("server-only", () => ({}));
vi.mock("./seed.js", () => ({ ensureSeeded: async () => {} }));

import {
  createAsset,
  updateAsset,
  deleteAsset,
  listAssets,
  assetsValuer,
  AssetInputError,
  estimateAssetValue,
  clearMarketDataCache,
} from "./assetsService.js";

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

// Shaped like INE's JSON answer; figures are made up.
const ine = [{ Dados: { "2º Trimestre de 2026": [{ geodsg: "Lisboa", dim_3: "T", dim_3_t: "Total", valor: "5000" }] } }];

describe("market estimate", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    clearMarketDataCache();
  });

  it("keeps a map point, municipality and area, and rejects bad ones", async () => {
    const a = await createAsset({ ...home, latitude: "38,7223", longitude: "-9.1393", municipality: " Lisboa ", areaM2: "90,5" });
    expect(a.location).toEqual({ latitude: 38.7223, longitude: -9.1393 });
    expect(a.municipality).toBe("Lisboa");
    expect(a.areaM2).toBe(90.5);
    await expect(createAsset({ ...home, latitude: "38.7" })).rejects.toMatchObject({ code: "location" });
    await expect(createAsset({ ...home, latitude: "100", longitude: "0" })).rejects.toMatchObject({ code: "location" });
    await expect(createAsset({ ...home, areaM2: "-3" })).rejects.toMatchObject({ code: "area" });
    await deleteAsset(a.id);
  });

  it("sets the value from INE's median €/m² × area, as of today, and keeps the estimate on edit", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(ine), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const a = await createAsset({ ...home, municipality: "lisboa", areaM2: "100" });
    const e = await estimateAssetValue(a.id, "2026-11-29");
    expect(e).toMatchObject({ source: "INE", pricePerM2: 5000, value: 500000, place: "Lisboa", estimatedOn: "2026-11-29" });
    let saved = (await listAssets()).find((x) => x.id === a.id)!;
    expect(saved.value.toDecimalString()).toBe("500000.00");
    expect(saved.valuedAt.toString()).toBe("2026-11-29");
    // Cached for the day: a second estimate doesn't ask INE again.
    await estimateAssetValue(a.id, "2026-11-29");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await updateAsset(a.id, { ...home, name: "Renamed", municipality: "Lisboa", areaM2: "100" });
    saved = (await listAssets()).find((x) => x.id === a.id)!;
    expect(saved.lastEstimate?.pricePerM2).toBe(5000);
    await deleteAsset(a.id);
  });

  it("says why it can't estimate", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 200 })));
    const noArea = await createAsset({ ...home, municipality: "Lisboa" });
    await expect(estimateAssetValue(noArea.id, "2026-11-29")).rejects.toMatchObject({ code: "no_area" });
    const noPlace = await createAsset({ ...home, areaM2: "80" });
    await expect(estimateAssetValue(noPlace.id, "2026-11-29")).rejects.toMatchObject({ code: "no_municipality" });
    const ok = await createAsset({ ...home, municipality: "Porto", areaM2: "80" });
    await expect(estimateAssetValue(ok.id, "2026-11-29")).rejects.toMatchObject({ code: "unavailable" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(ine), { status: 200 })));
    await expect(estimateAssetValue(ok.id, "2026-11-29")).rejects.toMatchObject({ code: "no_data" });
    await expect(estimateAssetValue("missing", "2026-11-29")).rejects.toMatchObject({ code: "not_found" });
  });
});
