import { AssetMapPicker, type AssetMapPickerLabels } from "./AssetMapPicker.js";

/**
 * Things owned outside the bank accounts (home, apartment, car) with their value on a
 * date and a yearly change, for net worth. Each row is its own form: edit in place, save
 * or delete; the last row adds a new one.
 */
export interface AssetRow {
  id: string;
  name: string;
  kind: string;
  value: string;
  currency: string;
  valuedAt: string;
  annualChangePercent: string;
  acquiredOn?: string;
  /** Formatted value today. */
  valueToday: string;
  latitude?: number;
  longitude?: number;
  municipality?: string;
  areaM2?: string;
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
  annualChange: string;
  annualChangeHint: string;
  acquiredOn: string;
  valueToday: string;
  total: string;
  add: string;
  save: string;
  delete: string;
  empty: string;
  area: string;
  estimate: string;
  estimateHint: string;
  map: AssetMapPickerLabels;
  error?: string;
  /** Outcome of the last estimate (success or why it failed). */
  estimateNotice?: { text: string; ok: boolean };
}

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
      <label className="flex flex-col gap-1 eyebrow" title={labels.annualChangeHint}>
        {labels.annualChange}
        <input name="annualChangePercent" inputMode="decimal" defaultValue={row?.annualChangePercent ?? "0"} className={input} />
      </label>
      <label className="flex flex-col gap-1 eyebrow">
        {labels.acquiredOn}
        <input type="date" name="acquiredOn" defaultValue={row?.acquiredOn ?? ""} className={input} />
      </label>
      <label className="flex flex-col gap-1 eyebrow">
        {labels.area}
        <input name="areaM2" inputMode="decimal" defaultValue={row?.areaM2 ?? ""} className={input} />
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

export function AssetsCard({
  rows,
  total,
  labels,
  defaultCurrency,
  today,
  saveAction,
  deleteAction,
  estimateAction,
}: {
  rows: AssetRow[];
  total?: string;
  labels: AssetsCardLabels;
  defaultCurrency: string;
  today: string;
  saveAction: (formData: FormData) => Promise<void>;
  deleteAction: (formData: FormData) => Promise<void>;
  estimateAction: (formData: FormData) => Promise<void>;
}) {
  return (
    <div id="assets" className="bg-surface-container-lowest border border-outline-variant rounded-sm p-4 md:p-6" data-testid="assets-card">
      <div className="flex items-end justify-between gap-3 flex-wrap">
        <h2 className="text-headline-sm text-on-surface">{labels.title}</h2>
        {total ? (
          <span className="text-label-md text-on-surface">
            {labels.total}: <span className="font-semibold">{total}</span>
          </span>
        ) : null}
      </div>
      <p className="text-body-md text-on-surface-variant mt-1 mb-stack-md">{labels.help}</p>
      {labels.error ? <p className="text-label-md text-status-danger mb-3">{labels.error}</p> : null}
      {labels.estimateNotice ? (
        <p className={`text-label-md mb-3 ${labels.estimateNotice.ok ? "text-status-healthy" : "text-status-danger"}`} data-testid="asset-estimate-notice">
          {labels.estimateNotice.text}
        </p>
      ) : null}
      {rows.length === 0 ? <p className="text-body-md text-on-surface-variant mb-stack-md">{labels.empty}</p> : null}
      <div className="flex flex-col gap-3">
        {rows.map((row) => (
          <form key={row.id} action={saveAction} className="grid grid-cols-2 md:grid-cols-8 gap-2 items-end border-b border-outline-variant pb-3" data-testid="asset-row">
            <input type="hidden" name="assetId" value={row.id} />
            <Fields row={row} labels={labels} defaultCurrency={defaultCurrency} today={today} />
            <div className="flex flex-col gap-1 col-span-2 md:col-span-8 md:flex-row md:items-center md:justify-between">
              <span className="text-body-sm text-on-surface-variant">
                {labels.valueToday}: <span className="text-on-surface font-medium">{row.valueToday}</span>
                {row.estimateNote ? <span className="block text-label-sm">{row.estimateNote}</span> : null}
              </span>
              <span className="flex flex-wrap gap-3 items-center">
                <button type="submit" formAction={estimateAction} className="text-label-sm text-primary" title={labels.estimateHint}>
                  {labels.estimate}
                </button>
                <button type="submit" className="text-label-sm text-primary">
                  {labels.save}
                </button>
                <button type="submit" formAction={deleteAction} formNoValidate className="text-label-sm text-status-danger">
                  {labels.delete}
                </button>
              </span>
            </div>
          </form>
        ))}
        <form action={saveAction} className="grid grid-cols-2 md:grid-cols-8 gap-2 items-end" data-testid="asset-new">
          <Fields labels={labels} defaultCurrency={defaultCurrency} today={today} />
          <div className="col-span-2 md:col-span-8">
            <button type="submit" className="bg-primary text-on-primary rounded-lg px-4 py-2 text-label-md font-medium hover:opacity-90">
              {labels.add}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
