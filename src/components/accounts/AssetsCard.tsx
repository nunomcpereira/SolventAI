"use client";

import { useActionState } from "react";
import { useKeepValuesSubmit } from "../ui/useKeepValuesSubmit.js";
import { AssetMapPicker, type AssetMapPickerLabels } from "./AssetMapPicker.js";
import { TYPOLOGIES } from "../../engine/assets/marketEstimate.js";

/**
 * Things owned outside the bank accounts (home, apartment, car) at their last known value,
 * for net worth. Each row is its own form: edit in place, recalculate, save or delete; the
 * last row adds a new one. Outcomes show next to the row clicked, and the page stays put.
 */
export interface AssetRow {
  id: string;
  name: string;
  kind: string;
  value: string;
  currency: string;
  valuedAt: string;
  acquiredOn?: string;
  /** Formatted value today. */
  valueToday: string;
  latitude?: number;
  longitude?: number;
  municipality?: string;
  areaM2?: string;
  typology?: string;
  pricePerM2?: string;
  priceSource?: string;
  /** Where the last market estimate came from, already worded. */
  estimateNote?: string;
}

export interface AssetsCardLabels {
  title: string;
  help: string;
  name: string;
  kind: string;
  kinds: Record<string, string>;
  value: string;
  valuedAt: string;
  acquiredOn: string;
  valueToday: string;
  total: string;
  add: string;
  save: string;
  delete: string;
  empty: string;
  area: string;
  typology: string;
  typologyNone: string;
  pricePerM2: string;
  priceSource: string;
  priceSourceHint: string;
  recalculate: string;
  recalculateHint: string;
  estimate: string;
  estimateHint: string;
  map: AssetMapPickerLabels;
  /** Messages for a bad field, keyed by AssetInputError code. */
  errors: Record<string, string>;
  /** Messages for a recalculation, keyed by "ok" or AssetEstimateError code. */
  estimateResults: Record<string, string>;
  /** "{updated}" and "{skipped}" are replaced. */
  recalculated: string;
  saved: string;
}

/** Mirrors AssetActionResult from the accounts page's actions. */
export type AssetCardResult =
  | { kind: "error"; assetId?: string; code: string }
  | { kind: "saved"; assetId?: string }
  | { kind: "deleted" }
  | { kind: "estimate"; assetId: string; code: string }
  | { kind: "recalc"; updated: number; skipped: number }
  | null;

const input = "border border-outline-variant rounded-lg px-2 py-1.5 text-body-sm bg-surface-container-lowest focus:outline-none focus:border-primary w-full min-w-0";

function Fields({ row, labels, defaultCurrency, today }: { row?: AssetRow; labels: AssetsCardLabels; defaultCurrency: string; today: string }) {
  return (
    <>
      <label className="flex flex-col gap-1 eyebrow md:col-span-2">
        {labels.name}
        <input name="name" required defaultValue={row?.name ?? ""} className={input} />
      </label>
      <label className="flex flex-col gap-1 eyebrow">
        {labels.kind}
        <select name="kind" defaultValue={row?.kind ?? "home"} className={input}>
          {Object.entries(labels.kinds).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 eyebrow">
        {labels.value} ({row?.currency ?? defaultCurrency})
        <input name="value" required inputMode="decimal" defaultValue={row?.value ?? ""} className={input} />
      </label>
      <label className="flex flex-col gap-1 eyebrow">
        {labels.valuedAt}
        <input type="date" name="valuedAt" required defaultValue={row?.valuedAt ?? today} className={input} />
      </label>
      <label className="flex flex-col gap-1 eyebrow">
        {labels.acquiredOn}
        <input type="date" name="acquiredOn" defaultValue={row?.acquiredOn ?? ""} className={input} />
      </label>
      <label className="flex flex-col gap-1 eyebrow">
        {labels.area}
        <input name="areaM2" inputMode="decimal" defaultValue={row?.areaM2 ?? ""} className={input} />
      </label>
      <label className="flex flex-col gap-1 eyebrow">
        {labels.typology}
        <select name="typology" defaultValue={row?.typology ?? ""} className={input}>
          <option value="">{labels.typologyNone}</option>
          {TYPOLOGIES.map((code) => (
            <option key={code} value={code}>
              {code.endsWith("5") ? `${code}+` : code}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 eyebrow">
        {labels.pricePerM2}
        <input name="pricePerM2" inputMode="decimal" defaultValue={row?.pricePerM2 ?? ""} className={input} />
      </label>
      <label className="flex flex-col gap-1 eyebrow md:col-span-3">
        {labels.priceSource}
        <input name="priceSource" defaultValue={row?.priceSource ?? ""} placeholder={labels.priceSourceHint} className={input} />
      </label>
      <AssetMapPicker
        {...(row?.latitude !== undefined ? { latitude: row.latitude } : {})}
        {...(row?.longitude !== undefined ? { longitude: row.longitude } : {})}
        {...(row?.municipality ? { municipality: row.municipality } : {})}
        labels={labels.map}
      />
      <input type="hidden" name="assetCurrency" value={row?.currency ?? defaultCurrency} />
    </>
  );
}

function Notice({ text, ok }: { text: string; ok: boolean }) {
  return (
    <p className={`text-label-md ${ok ? "text-status-healthy" : "text-status-danger"}`} role="status" data-testid="asset-estimate-notice">
      {text}
    </p>
  );
}

/** A key that changes when the row's saved data does, so its inputs show the new values. */
function rowKey(row: AssetRow): string {
  return [row.id, row.value, row.valuedAt, row.pricePerM2, row.priceSource, row.areaM2, row.municipality, row.latitude, row.longitude].join("|");
}

export function AssetsCard({
  rows,
  total,
  labels,
  defaultCurrency,
  today,
  action,
}: {
  rows: AssetRow[];
  total?: string;
  labels: AssetsCardLabels;
  defaultCurrency: string;
  today: string;
  action: (prev: AssetCardResult, formData: FormData) => Promise<AssetCardResult>;
}) {
  const [result, run, pending] = useActionState(action, null);
  const onSubmit = useKeepValuesSubmit(run);
  const messageFor = (r: AssetCardResult): { text: string; ok: boolean } | undefined => {
    if (!r) return undefined;
    if (r.kind === "error") return { text: labels.errors[r.code] ?? r.code, ok: false };
    if (r.kind === "estimate") return { text: labels.estimateResults[r.code] ?? r.code, ok: r.code === "ok" };
    if (r.kind === "saved") return { text: labels.saved, ok: true };
    if (r.kind === "recalc") {
      return { text: labels.recalculated.replace("{updated}", String(r.updated)).replace("{skipped}", String(r.skipped)), ok: r.skipped === 0 };
    }
    return undefined;
  };
  const message = messageFor(result);
  const rowOf = result && "assetId" in result ? result.assetId : undefined;
  const topMessage = message && result?.kind === "recalc" ? message : undefined;
  const newMessage = message && rowOf === undefined && (result?.kind === "saved" || result?.kind === "error") ? message : undefined;
  return (
    <div id="assets" className="bg-surface-container-lowest border border-outline-variant rounded-sm p-4 md:p-6" data-testid="assets-card" aria-busy={pending}>
      <div className="flex items-end justify-between gap-3 flex-wrap">
        <h2 className="text-headline-sm text-on-surface">{labels.title}</h2>
        <span className="flex items-center gap-4 flex-wrap">
          {total ? (
            <span className="text-label-md text-on-surface">
              {labels.total}: <span className="font-semibold">{total}</span>
            </span>
          ) : null}
          {rows.length > 0 ? (
            <form onSubmit={onSubmit}>
              <button
                type="submit"
                name="_op"
                value="recalc"
                disabled={pending}
                className="text-label-md text-primary underline underline-offset-4 disabled:opacity-50"
                title={labels.recalculateHint}
                data-testid="assets-recalculate"
              >
                {labels.recalculate}
              </button>
            </form>
          ) : null}
        </span>
      </div>
      <p className="text-body-md text-on-surface-variant mt-1 mb-stack-md">{labels.help}</p>
      {topMessage ? <div className="mb-3"><Notice {...topMessage} /></div> : null}
      {rows.length === 0 ? <p className="text-body-md text-on-surface-variant mb-stack-md">{labels.empty}</p> : null}
      <div className="flex flex-col gap-3">
        {rows.map((row) => (
          <form key={rowKey(row)} onSubmit={onSubmit} className="grid grid-cols-2 md:grid-cols-8 gap-2 items-end border-b border-outline-variant pb-3" data-testid="asset-row">
            <input type="hidden" name="assetId" value={row.id} />
            <Fields row={row} labels={labels} defaultCurrency={defaultCurrency} today={today} />
            <div className="flex flex-col gap-1 col-span-2 md:col-span-8 md:flex-row md:items-center md:justify-between">
              <span className="text-body-sm text-on-surface-variant">
                {labels.valueToday}: <span className="text-on-surface font-medium">{row.valueToday}</span>
                {row.estimateNote ? <span className="block text-label-sm">{row.estimateNote}</span> : null}
              </span>
              <span className="flex flex-wrap gap-3 items-center">
                <button type="submit" name="_op" value="estimate" disabled={pending} className="text-label-sm text-primary disabled:opacity-50" title={labels.estimateHint}>
                  {labels.estimate}
                </button>
                <button type="submit" name="_op" value="save" disabled={pending} className="text-label-sm text-primary disabled:opacity-50">
                  {labels.save}
                </button>
                <button type="submit" name="_op" value="delete" formNoValidate disabled={pending} className="text-label-sm text-status-danger disabled:opacity-50">
                  {labels.delete}
                </button>
              </span>
            </div>
            {message && rowOf === row.id ? (
              <div className="col-span-2 md:col-span-8">
                <Notice {...message} />
              </div>
            ) : null}
          </form>
        ))}
        <form key={`new-${result?.kind === "saved" && !rowOf ? rows.length : "x"}`} onSubmit={onSubmit} className="grid grid-cols-2 md:grid-cols-8 gap-2 items-end" data-testid="asset-new">
          <Fields labels={labels} defaultCurrency={defaultCurrency} today={today} />
          <div className="col-span-2 md:col-span-8 flex flex-wrap items-center gap-3">
            <button type="submit" name="_op" value="save" disabled={pending} className="bg-primary text-on-primary rounded-lg px-4 py-2 text-label-md font-medium hover:opacity-90 disabled:opacity-50">
              {labels.add}
            </button>
            {newMessage ? <Notice {...newMessage} /> : null}
          </div>
        </form>
      </div>
    </div>
  );
}
