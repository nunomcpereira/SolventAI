import "server-only";
import { randomUUID } from "node:crypto";
import { getDb } from "./db.js";
import { createSqliteAssetRepository } from "../db/repositories/index.js";
import { convertMoneyToCurrency } from "./exchangeRateService.js";
import { ASSET_KINDS, assetValueAt, type Asset, type AssetEstimate, type AssetKind } from "../../engine/assets/assetValue.js";
import { estimateValue, findMedianPricePerM2 } from "../../engine/assets/marketEstimate.js";
import { IsoDate } from "../../engine/dates/isoDate.js";
import { Money } from "../../engine/money/money.js";

export interface AssetInput {
  name: string;
  kind: string;
  /** Decimal string; "," accepted as decimal separator. */
  value: string;
  currency: string;
  valuedAt: string;
  /** Yearly change in percent, e.g. "3" or "-15". */
  annualChangePercent: string;
  acquiredOn?: string;
  /** Map point, decimal degrees; both or neither. */
  latitude?: string;
  longitude?: string;
  municipality?: string;
  /** Area in m², "," accepted. */
  areaM2?: string;
}

export class AssetInputError extends Error {
  constructor(public readonly code: "name" | "value" | "date" | "rate" | "location" | "area") {
    super(`Invalid asset ${code}`);
    this.name = "AssetInputError";
  }
}

const decimal = (v: string) => v.replace(/\s+/g, "").replace(",", ".");

function build(id: string, input: AssetInput): Asset {
  const name = input.name.trim();
  if (!name) throw new AssetInputError("name");
  const value = decimal(input.value);
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(value)) throw new AssetInputError("value");
  const rate = decimal(input.annualChangePercent || "0");
  if (!/^-?\d{1,3}(\.\d{1,4})?$/.test(rate) || Number(rate) < -100) throw new AssetInputError("rate");
  let valuedAt: IsoDate;
  let acquiredOn: IsoDate | undefined;
  try {
    valuedAt = IsoDate.fromString(input.valuedAt);
    acquiredOn = input.acquiredOn ? IsoDate.fromString(input.acquiredOn) : undefined;
  } catch {
    throw new AssetInputError("date");
  }
  const lat = decimal(input.latitude ?? "");
  const lng = decimal(input.longitude ?? "");
  let location: Asset["location"];
  if (lat || lng) {
    const latitude = Number(lat);
    const longitude = Number(lng);
    if (!lat || !lng || !Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
      throw new AssetInputError("location");
    }
    location = { latitude, longitude };
  }
  const areaRaw = decimal(input.areaM2 ?? "");
  let areaM2: number | undefined;
  if (areaRaw) {
    areaM2 = Number(areaRaw);
    if (!Number.isFinite(areaM2) || areaM2 <= 0 || areaM2 > 100000) throw new AssetInputError("area");
  }
  const municipality = input.municipality?.trim().slice(0, 100);
  return {
    id,
    name,
    ...(location ? { location } : {}),
    ...(municipality ? { municipality } : {}),
    ...(areaM2 !== undefined ? { areaM2 } : {}),
    kind: (ASSET_KINDS as readonly string[]).includes(input.kind) ? (input.kind as AssetKind) : "other",
    value: Money.fromDecimalString(value, input.currency || "EUR"),
    valuedAt,
    annualChangeRate: Number(rate) / 100,
    ...(acquiredOn ? { acquiredOn } : {}),
  };
}

export async function listAssets(): Promise<Asset[]> {
  return createSqliteAssetRepository(await getDb()).list();
}

export async function createAsset(input: AssetInput): Promise<Asset> {
  const asset = build(randomUUID(), input);
  createSqliteAssetRepository(await getDb()).save(asset);
  return asset;
}

export async function updateAsset(id: string, input: AssetInput): Promise<Asset> {
  const repo = createSqliteAssetRepository(await getDb());
  const previous = repo.find(id);
  // Editing keeps the last market estimate, which says where the value came from.
  const asset = { ...build(id, input), ...(previous?.lastEstimate ? { lastEstimate: previous.lastEstimate } : {}) };
  repo.save(asset);
  return asset;
}

export type EstimateErrorCode = "not_found" | "no_municipality" | "no_area" | "unavailable" | "no_data";

export class AssetEstimateError extends Error {
  constructor(public readonly code: EstimateErrorCode) {
    super(`Can't estimate the asset's value: ${code}`);
    this.name = "AssetEstimateError";
  }
}

/** INE indicator 0012241: median €/m² of dwelling sales in the last 12 months, all places and quarters. */
const INE_URL = "https://www.ine.pt/ine/json_indicador/pindica.jsp?op=2&varcd=0012241&Dim1=T&lang=PT";
const INE_TTL_MS = 24 * 60 * 60 * 1000;
let ineCache: { at: number; data: unknown } | undefined;

async function fetchIne(): Promise<unknown> {
  if (ineCache && Date.now() - ineCache.at < INE_TTL_MS) return ineCache.data;
  let data: unknown;
  try {
    // SOLVENT_INE_URL points tests at a local address instead of the real INE.
    const res = await fetch(process.env["SOLVENT_INE_URL"] || INE_URL, { headers: { Accept: "application/json", "User-Agent": "SolventAI/0.1 (personal finance app)" }, signal: AbortSignal.timeout(30000) });
    const text = res.ok ? await res.text() : "";
    data = text.trim() ? JSON.parse(text) : undefined;
  } catch {
    data = undefined;
  }
  if (data === undefined) throw new AssetEstimateError("unavailable");
  ineCache = { at: Date.now(), data };
  return data;
}

/** For tests: forget the cached INE answer. */
export function clearMarketDataCache(): void {
  ineCache = undefined;
}

/**
 * Estimates a property's market value today from INE's median €/m² for its municipality
 * × its area, and makes that the asset's value as of today (its yearly change then applies
 * from today on). Nothing about the property is sent: INE is asked for every place at
 * once, and the municipality is matched here.
 */
export async function estimateAssetValue(id: string, today: string): Promise<AssetEstimate> {
  const repo = createSqliteAssetRepository(await getDb());
  const asset = repo.find(id);
  if (!asset) throw new AssetEstimateError("not_found");
  if (!asset.municipality) throw new AssetEstimateError("no_municipality");
  if (!asset.areaM2) throw new AssetEstimateError("no_area");
  const figure = findMedianPricePerM2(await fetchIne(), asset.municipality);
  if (!figure) throw new AssetEstimateError("no_data");
  const value = estimateValue(figure.pricePerM2, asset.areaM2);
  const estimate: AssetEstimate = { source: "INE", ...figure, areaM2: asset.areaM2, value, estimatedOn: today };
  repo.save({
    ...asset,
    value: Money.fromDecimalString(String(value), asset.value.currency),
    valuedAt: IsoDate.fromString(today),
    lastEstimate: estimate,
  });
  return estimate;
}

export async function deleteAsset(id: string): Promise<void> {
  createSqliteAssetRepository(await getDb()).delete(id);
}

/**
 * A function giving the total value of every asset on a date, in `currency`. Exchange
 * rates are resolved once (today's), so it can be called for every period of a projection.
 */
export async function assetsValuer(currency: string): Promise<(date: string) => Money> {
  const assets = await listAssets();
  const rates = await Promise.all(
    assets.map(async (a) => {
      const unit = Money.fromDecimalString("1000000", a.value.currency);
      return Number((await convertMoneyToCurrency(unit, currency)).minorUnits) / Number(unit.minorUnits);
    }),
  );
  return (date: string) => {
    const d = IsoDate.fromString(date);
    const minor = assets.reduce((sum, a, i) => sum + Number(assetValueAt(a, d).minorUnits) * rates[i]!, 0);
    return Money.fromMinorUnits(BigInt(Math.round(minor)), currency);
  };
}
