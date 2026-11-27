import { type Database } from "../client.js";
import { type Asset, type AssetKind, ASSET_KINDS } from "../../../engine/assets/assetValue.js";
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
  };
}

export function createSqliteAssetRepository(db: Database) {
  return {
    list(): Asset[] {
      const rows = db.prepare("SELECT * FROM assets ORDER BY name, id").all() as unknown as AssetRow[];
      return rows.map(rowToAsset);
    },
    save(asset: Asset): void {
      db.prepare(
        `INSERT INTO assets (id, name, kind, value_minor_units, currency, valued_at, annual_change_rate, acquired_on)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name, kind = excluded.kind, value_minor_units = excluded.value_minor_units,
           currency = excluded.currency, valued_at = excluded.valued_at,
           annual_change_rate = excluded.annual_change_rate, acquired_on = excluded.acquired_on`,
      ).run(
        asset.id,
        asset.name,
        asset.kind,
        asset.value.minorUnits.toString(),
        asset.value.currency,
        asset.valuedAt.toString(),
        String(asset.annualChangeRate),
        asset.acquiredOn?.toString() ?? null,
      );
    },
    delete(id: string): void {
      db.prepare("DELETE FROM assets WHERE id = ?").run(id);
    },
  };
}
