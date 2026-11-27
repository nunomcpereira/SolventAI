"use client";

import { Fragment, useState } from "react";

export interface IncomeFileLink {
  id: string;
  name: string;
}

export interface IncomeMonthRow {
  period: string;
  label: string;
  gross: string;
  net: string;
  irsRate: string;
  files: IncomeFileLink[];
}

export interface IncomeYearRow {
  year: number;
  /** Months the figures cover, as shown. */
  monthCount: string;
  partial: boolean;
  /** Set when the year's figures come from the Social Security statement (net estimated). */
  declared?: { badge: string; title: string };
  gross: string;
  net: string;
  irsRate: string;
  growth: string;
  /** Average monthly net × 12. */
  totalNet: string;
  months: IncomeMonthRow[];
}

export interface IncomeHistoryTableLabels {
  year: string;
  months: string;
  avgGross: string;
  avgNet: string;
  effectiveIrs: string;
  growth: string;
  totalNet: string;
  showMonths: string;
  download: string;
  exclude: string;
  grandTotal: string;
  grandTotalHint: string;
}

const CELL = "py-1.5 pr-3 text-right";

/** Years, each expandable into its months; a month row links to the payslip PDF(s). */
export function IncomeHistoryTable({
  years,
  grandTotalNet,
  labels,
  excludeAction,
}: {
  years: IncomeYearRow[];
  /** Sum of every year's average monthly net × 12. */
  grandTotalNet: string;
  labels: IncomeHistoryTableLabels;
  /** Server action leaving one payslip (form field "fileId") out of the history. */
  excludeAction: (formData: FormData) => void | Promise<void>;
}) {
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const toggle = (year: number) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(year)) next.delete(year);
      else next.add(year);
      return next;
    });

  return (
    <div className="overflow-x-auto">
      <table className="w-full table-fixed text-body-md min-w-[640px]">
        <colgroup>
          <col className="w-28" />
          <col className="w-16" />
          <col />
          <col />
          <col />
          <col className="w-20" />
          <col className="w-24" />
        </colgroup>
        <thead>
          <tr className="text-label-sm text-on-surface-variant border-b border-outline-variant">
            <th scope="col" className="py-2 pr-3 text-left font-normal">
              {labels.year}
            </th>
            <th scope="col" className="py-2 pr-3 text-right font-normal">
              {labels.months}
            </th>
            <th scope="col" className="py-2 pr-3 text-right font-normal">
              {labels.avgGross}
            </th>
            <th scope="col" className="py-2 pr-3 text-right font-normal">
              {labels.avgNet}
            </th>
            <th scope="col" className="py-2 pr-3 text-right font-normal">
              {labels.totalNet}
            </th>
            <th scope="col" className="py-2 pr-3 text-right font-normal">
              {labels.effectiveIrs}
            </th>
            <th scope="col" className="py-2 text-right font-normal">
              {labels.growth}
            </th>
          </tr>
        </thead>
        <tbody className="font-mono text-[13px] md:text-body-md">
          {years.map((y) => {
            const isOpen = open.has(y.year);
            return (
              <Fragment key={y.year}>
                <tr className={`border-b border-outline-variant ${y.partial ? "text-on-surface-variant" : "text-on-surface"}`}>
                  <th scope="row" className="py-1.5 pr-3 text-left font-normal">
                    <span className="flex items-center gap-1.5">
                      {y.months.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => toggle(y.year)}
                          aria-expanded={isOpen}
                          aria-label={labels.showMonths.replace("{year}", String(y.year))}
                          className="flex items-center gap-1.5 hover:text-primary"
                        >
                          <span aria-hidden className="w-3 text-on-surface-variant">
                            {isOpen ? "−" : "+"}
                          </span>
                          {y.year}
                        </button>
                      ) : (
                        <span className="flex items-center gap-1.5">
                          <span aria-hidden className="w-3" />
                          {y.year}
                        </span>
                      )}
                      {y.declared ? (
                        <span title={y.declared.title} className="font-sans text-[10px] leading-none px-1 py-0.5 rounded-sm border border-outline-variant text-on-surface-variant">
                          {y.declared.badge}
                          <span className="sr-only"> ({y.declared.title})</span>
                        </span>
                      ) : null}
                    </span>
                  </th>
                  <td className={`${CELL} whitespace-nowrap`}>{y.monthCount}</td>
                  <td className={CELL}>{y.gross}</td>
                  <td className={CELL}>{y.net}</td>
                  <td className={CELL}>{y.totalNet}</td>
                  <td className={CELL}>{y.irsRate}</td>
                  <td className="py-1.5 text-right">{y.growth}</td>
                </tr>
                {isOpen
                  ? y.months.map((m) => (
                      <tr key={m.period} className="border-b border-outline-variant bg-surface-container-low text-on-surface">
                        <th scope="row" className="py-1.5 pr-3 pl-5 text-left font-sans font-normal text-label-md">
                          {m.label}
                        </th>
                        <td className={CELL} />
                        <td className={CELL}>{m.gross}</td>
                        <td className={CELL}>{m.net}</td>
                        <td className={CELL} />
                        <td className={CELL}>{m.irsRate}</td>
                        <td className="py-1.5 text-right">
                          <span className="inline-flex flex-col items-end gap-1">
                            {m.files.map((f) => (
                              <span key={f.id} className="inline-flex items-center gap-1.5">
                                <a
                                  key={f.id}
                                  href={`/api/payslips/${f.id}`}
                                  download={f.name}
                                  title={f.name}
                                  aria-label={`${labels.download}: ${f.name}`}
                                  className="inline-flex items-center text-primary hover:opacity-80"
                                >
                                  <span className="material-symbols-outlined" aria-hidden style={{ fontSize: "18px" }}>
                                    download
                                  </span>
                                </a>
                                <form action={excludeAction} className="inline-flex">
                                  <input type="hidden" name="fileId" value={f.id} />
                                  <button
                                    type="submit"
                                    title={labels.exclude}
                                    aria-label={`${labels.exclude}: ${f.name}`}
                                    className="inline-flex items-center text-on-surface-variant hover:text-status-danger"
                                  >
                                    <span className="material-symbols-outlined" aria-hidden style={{ fontSize: "18px" }}>
                                      delete
                                    </span>
                                  </button>
                                </form>
                              </span>
                            ))}
                          </span>
                        </td>
                      </tr>
                    ))
                  : null}
              </Fragment>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-on-surface text-on-surface font-semibold">
            <th scope="row" colSpan={4} className="py-2 pr-3 text-left font-sans text-label-md" title={labels.grandTotalHint}>
              {labels.grandTotal}
              <span className="block font-normal text-label-sm text-on-surface-variant">{labels.grandTotalHint}</span>
            </th>
            <td className="py-2 pr-3 text-right font-mono">{grandTotalNet}</td>
            <td colSpan={2} />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
