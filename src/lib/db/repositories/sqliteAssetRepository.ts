import { type Database } from "../client.js";
import { type Asset, type AssetEstimate, type AssetKind, ASSET_KINDS } from "../../../engine/assets/assetValue.js";
import { IsoDate } from "../../../engine/dates/isoDate.js";
import { Money } from "../../../engine/money/money.js";

interface AssetRow {
  id: string;
  name: string;
  kind: string;
  value_minor_units: string;
  currency: string;
  valued_at: string;
  annual_change_rate: string;
  acquired_on: string | null;
  latitude: number | null;
  longitude: number | null;
  municipality: string | null;
  area_m2: number | null;
  estimate_json: string | null;
  typology: string | null;
  price_per_m2: number | null;
  price_source: string | null;
}

function parseEstimate(json: string | null): AssetEstimate | undefined {
  if (!json) return undefined;
  try {
    const e = JSON.parse(json) as AssetEstimate;
    return typeof e.pricePerM2 === "number" && typeof e.value === "number" ? e : undefined;
  } catch {
    return undefined;
  }
}

function rowToAsset(row: AssetRow): Asset {
  return {
    id: row.id,
    name: row.name,
    kind: (ASSET_KINDS as readonly string[]).includes(row.kind) ? (row.kind as AssetKind) : "other",
    value: Money.fromMinorUnits(BigInt(row.value_minor_units), row.currency),
    valuedAt: IsoDate.fromString(row.valued_at),
    annualChangeRate: Number(row.annual_change_rate),
    ...(row.acquired_on ? { acquiredOn: IsoDate.fromString(row.acquired_on) } : {}),
    ...(row.latitude !== null && row.longitude !== null ? { location: { latitude: row.latitude, longitude: row.longitude } } : {}),
    ...(row.municipality ? { municipality: row.municipality } : {}),
    ...(row.area_m2 !== null ? { areaM2: row.area_m2 } : {}),
    ...(row.typology ? { typology: row.typology } : {}),
    ...(row.price_per_m2 !== null ? { pricePerM2: row.price_per_m2 } : {}),
    ...(row.price_source ? { priceSource: row.price_source } : {}),
    ...(parseEstimate(row.estimate_json) ? { lastEstimate: parseEstimate(row.estimate_json)! } : {}),
  };
}

export function createSqliteAssetRepository(db: Database) {
  return {
    list(): Asset[] {
      const rows = db.prepare("SELECT * FROM assets ORDER BY name, id").all() as unknown as AssetRow[];
      return rows.map(rowToAsset);
    },
    find(id: string): Asset | undefined {
      const row = db.prepare("SELECT * FROM assets WHERE id = ?").get(id) as AssetRow | undefined;
      return row ? rowToAsset(row) : undefined;
    },
    save(asset: Asset): void {
      db.prepare(
        `INSERT INTO assets (id, name, kind, value_minor_units, currency, valued_at, annual_change_rate, acquired_on,
           latitude, longitude, municipality, area_m2, estimate_json, typology, price_per_m2, price_source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name, kind = excluded.kind, value_minor_units = excluded.value_minor_units,
           currency = excluded.currency, valued_at = excluded.valued_at,
           annual_change_rate = excluded.annual_change_rate, acquired_on = excluded.acquired_on,
           latitude = excluded.latitude, longitude = excluded.longitude, municipality = excluded.municipality,
           area_m2 = excluded.area_m2, estimate_json = excluded.estimate_json, typology = excluded.typology,
           price_per_m2 = excluded.price_per_m2, price_source = excluded.price_source`,
      ).run(
        asset.id,
        asset.name,
        asset.kind,
        asset.value.minorUnits.toString(),
        asset.value.currency,
        asset.valuedAt.toString(),
        String(asset.annualChangeRate),
        asset.acquiredOn?.toString() ?? null,
        asset.location?.latitude ?? null,
        asset.location?.longitude ?? null,
        asset.municipality ?? null,
        asset.areaM2 ?? null,
        asset.lastEstimate ? JSON.stringify(asset.lastEstimate) : null,
        asset.typology ?? null,
        asset.pricePerM2 ?? null,
        asset.priceSource ?? null,
      );
    },
    delete(id: string): void {
      db.prepare("DELETE FROM assets WHERE id = ?").run(id);
    },
  };
}
