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
  monthCount: number;
  partial: boolean;
  gross: string;
  net: string;
  irsRate: string;
  growth: string;
  months: IncomeMonthRow[];
}

export interface IncomeHistoryTableLabels {
  year: string;
  months: string;
  avgGross: string;
  avgNet: string;
  effectiveIrs: string;
  growth: string;
  showMonths: string;
  download: string;
}

const CELL = "py-1.5 pr-3 text-right";

/** Years, each expandable into its months; a month row links to the payslip PDF(s). */
export function IncomeHistoryTable({ years, labels }: { years: IncomeYearRow[]; labels: IncomeHistoryTableLabels }) {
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
      <table className="w-full table-fixed text-body-md min-w-[520px]">
        <colgroup>
          <col className="w-28" />
          <col className="w-16" />
          <col />
          <col />
          <col className="w-20" />
          <col className="w-24" />
        </colgroup>
        <thead>
          <tr className="text-label-sm text-on-surface-variant border-b border-outline-variant">
            <th scope="col" className="py-2 pr-3 text-left font-normal">{labels.year}</th>
            <th scope="col" className="py-2 pr-3 text-right font-normal">{labels.months}</th>
            <th scope="col" className="py-2 pr-3 text-right font-normal">{labels.avgGross}</th>
            <th scope="col" className="py-2 pr-3 text-right font-normal">{labels.avgNet}</th>
            <th scope="col" className="py-2 pr-3 text-right font-normal">{labels.effectiveIrs}</th>
            <th scope="col" className="py-2 text-right font-normal">{labels.growth}</th>
          </tr>
        </thead>
        <tbody className="font-mono text-[13px] md:text-body-md">
          {years.map((y) => {
            const isOpen = open.has(y.year);
            return (
              <Fragment key={y.year}>
                <tr className={`border-b border-outline-variant ${y.partial ? "text-on-surface-variant" : "text-on-surface"}`}>
                  <th scope="row" className="py-1.5 pr-3 text-left font-normal">
                    <button
                      type="button"
                      onClick={() => toggle(y.year)}
                      aria-expanded={isOpen}
                      aria-label={labels.showMonths.replace("{year}", String(y.year))}
                      className="flex items-center gap-1.5 hover:text-primary"
                    >
                      <span aria-hidden className="w-3 text-on-surface-variant">{isOpen ? "−" : "+"}</span>
                      {y.year}
                    </button>
                  </th>
                  <td className={CELL}>{y.monthCount}</td>
                  <td className={CELL}>{y.gross}</td>
                  <td className={CELL}>{y.net}</td>
                  <td className={CELL}>{y.irsRate}</td>
                  <td className="py-1.5 text-right">{y.growth}</td>
                </tr>
                {isOpen
                  ? y.months.map((m) => (
                      <tr key={m.period} className="border-b border-outline-variant bg-surface-container-low text-on-surface">
                        <th scope="row" className="py-1.5 pr-3 pl-5 text-left font-sans font-normal text-label-md">{m.label}</th>
                        <td className={CELL} />
                        <td className={CELL}>{m.gross}</td>
                        <td className={CELL}>{m.net}</td>
                        <td className={CELL}>{m.irsRate}</td>
                        <td className="py-1.5 text-right">
                          <span className="inline-flex gap-1">
                            {m.files.map((f) => (
                              <a
                                key={f.id}
                                href={`/api/payslips/${f.id}`}
                                download={f.name}
                                title={f.name}
                                aria-label={`${labels.download}: ${f.name}`}
                                className="inline-flex items-center text-primary hover:opacity-80"
                              >
                                <span className="material-symbols-outlined" aria-hidden style={{ fontSize: "18px" }}>download</span>
                              </a>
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
      </table>
    </div>
  );
}
