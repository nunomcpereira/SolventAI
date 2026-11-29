import { IsoDate } from "../dates/isoDate.js";
import { Money } from "../money/money.js";

/**
 * Something owned outside the bank accounts (a home, an apartment, a car) that counts
 * towards net worth. Its value is known on one date and changes by a yearly rate from
 * there: positive for a home that appreciates, negative for a car that depreciates.
 */
export type AssetKind = "home" | "property" | "vehicle" | "other";

export const ASSET_KINDS: readonly AssetKind[] = ["home", "property", "vehicle", "other"];

export interface Asset {
  id: string;
  name: string;
  kind: AssetKind;
  value: Money;
  /** Date `value` was known on. */
  valuedAt: IsoDate;
  /** Yearly change as a fraction, e.g. 0.03 or -0.15. */
  annualChangeRate: number;
  /** Date it was bought — worth nothing before it. */
  acquiredOn?: IsoDate;
  /** Map point (WGS84). */
  location?: { latitude: number; longitude: number };
  /** Municipality (concelho), for the official price per m². */
  municipality?: string;
  areaM2?: number;
  /** The zone's price per m², and where it came from (e.g. "INE, 2.º trimestre de 2026, Rio Tinto"). */
  pricePerM2?: number;
  priceSource?: string;
  /** "T0".."T5" (apartment) or "V0".."V5" (house); 5 means 5 or more bedrooms. */
  typology?: string;
  /** The last market estimate, kept to show where the value came from. */
  lastEstimate?: AssetEstimate;
}

export interface AssetEstimate {
  /** "INE" when read from INE now; "saved" when INE didn't answer and the asset's own price per m² was used. */
  source: "INE" | "saved";
  pricePerM2: number;
  /** Period of the figure as the source names it. */
  period: string;
  place: string;
  /** Typology the price is for, as the source names it ("Total" if the home's wasn't there). */
  typology?: string;
  areaM2: number;
  /** Estimated value, in the asset's currency (whole units). */
  value: number;
  /** ISO date it was estimated on. */
  estimatedOn: string;
}

function monthsBetween(from: IsoDate, to: IsoDate): number {
  return (to.year - from.year) * 12 + (to.month - from.month) + (to.day - from.day) / 30;
}

/** The asset's value on `date`, compounding its yearly rate from `valuedAt` (both ways). */
export function assetValueAt(asset: Asset, date: IsoDate): Money {
  if (asset.acquiredOn && date.isBefore(asset.acquiredOn)) return Money.zero(asset.value.currency);
  // A depreciation of -100% or worse leaves nothing.
  if (asset.annualChangeRate <= -1) return date.isBefore(asset.valuedAt) ? asset.value : Money.zero(asset.value.currency);
  const factor = Math.pow(1 + asset.annualChangeRate, monthsBetween(asset.valuedAt, date) / 12);
  const minor = Math.round(Number(asset.value.minorUnits) * factor);
  return Money.fromMinorUnits(BigInt(Math.max(0, minor)), asset.value.currency);
}
