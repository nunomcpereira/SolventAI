import "server-only";
import { randomUUID } from "node:crypto";
import { getDb } from "./db.js";
import { createSqliteAssetRepository } from "../db/repositories/index.js";
import { convertMoneyToCurrency } from "./exchangeRateService.js";
import { ASSET_KINDS, assetValueAt, type Asset, type AssetKind } from "../../engine/assets/assetValue.js";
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
}

export class AssetInputError extends Error {
  constructor(public readonly code: "name" | "value" | "date" | "rate") {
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
  return {
    id,
    name,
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
  const asset = build(id, input);
  createSqliteAssetRepository(await getDb()).save(asset);
  return asset;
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
