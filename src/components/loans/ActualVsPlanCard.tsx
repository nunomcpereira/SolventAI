"use client";

import { useState } from "react";
import { Bar, BarChart, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid } from "recharts";
import { CHART, AXIS_PROPS, TOOLTIP_PROPS, compactTick } from "../charts/chartTheme.js";

/** A figure as a number (geometry, comparisons) and as display text (pre-formatted on the server). */
export interface Figure {
  value: number;
  text: string;
}

export interface ActualVsPlanMonth {
  /** "YYYY-MM". */
  month: string;
  label: string;
  complete: boolean;
  total: Figure;
}

export interface DrillLine {
  label: string;
  amount: string;
}

export interface ActualVsPlanRow {
  category: string;
  label: string;
  plan: Figure;
  average: Figure;
  /** Actual per month, by month key (missing = nothing spent). */
  months: Record<string, Figure>;
  /** What makes up the actual figure: counterparties for the average, movements per month. */
  drill: { average: { lines: DrillLine[]; more: number }; byMonth: Record<string, { lines: DrillLine[]; more: number }> };
}

export interface ActualVsPlanLabels {
  average: string;
  running: string;
  category: string;
  plan: string;
  actual: string;
  deviation: string;
  total: string;
  unplanned: string;
  over: string;
  under: string;
  chartLabel: string;
  chooser: string;
  showMovements: string;
  averageDrill: string;
  more: string;
  none: string;
}

const AVERAGE = "average";
/** Deviations smaller than this (absolute and relative) read as "on plan". */
const TOLERANCE_ABS = 10;
const TOLERANCE_REL = 0.1;

export function ActualVsPlanCard({
  months,
  rows,
  planTotal,
  averageTotal,
  completeMonthCount,
  formatMoney,
  labels,
}: {
  months: ActualVsPlanMonth[];
  rows: ActualVsPlanRow[];
  planTotal: Figure;
  averageTotal: Figure;
  completeMonthCount: number;
  formatMoney: { locale: string; currency: string };
  labels: ActualVsPlanLabels;
}) {
  const [selected, setSelected] = useState<string>(AVERAGE);
  const [expanded, setExpanded] = useState<string>();
  const fmt = new Intl.NumberFormat(formatMoney.locale, { style: "currency", currency: formatMoney.currency });
  const selectedMonth = months.find((m) => m.month === selected);
  const actualOf = (row: ActualVsPlanRow): Figure =>
    selected === AVERAGE ? row.average : (row.months[selected] ?? { value: 0, text: fmt.format(0) });
  const totalActual = selected === AVERAGE ? averageTotal : (selectedMonth?.total ?? { value: 0, text: fmt.format(0) });

  const deviation = (actual: number, plan: number) => {
    const diff = actual - plan;
    const relevant = Math.abs(diff) >= TOLERANCE_ABS && (plan === 0 || Math.abs(diff) / plan >= TOLERANCE_REL);
    const sign = diff > 0 ? "+" : diff < 0 ? "−" : "";
    const text = `${sign}${fmt.format(Math.abs(diff))}`;
    if (!relevant) return <span className="text-on-surface-variant">{text}</span>;
    return diff > 0 ? (
      <span className="text-status-warning">
        <span aria-hidden>▲ </span>
        {text}
        <span className="sr-only"> {labels.over}</span>
      </span>
    ) : (
      <span className="text-status-healthy">
        <span aria-hidden>▼ </span>
        {text}
        <span className="sr-only"> {labels.under}</span>
      </span>
    );
  };

  const chartData = months.map((m) => ({ ...m, value: m.total.value }));
  const chip = (key: string, text: string) => (
    <button
      key={key}
      type="button"
      onClick={() => setSelected(key)}
      aria-pressed={selected === key}
      className={`text-label-sm px-2.5 py-1 rounded-sm border transition-colors ${
        selected === key ? "border-primary text-primary" : "border-outline-variant text-on-surface-variant hover:text-on-surface"
      }`}
    >
      {text}
    </button>
  );

  return (
    <div className="flex flex-col gap-stack-md">
      <div role="img" aria-label={labels.chartLabel} className="h-[220px] w-full min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={chartData} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={CHART.grid} vertical={false} />
            <XAxis dataKey="label" {...AXIS_PROPS} interval="preserveStartEnd" />
            <YAxis {...AXIS_PROPS} tickFormatter={compactTick} width={44} />
            <Tooltip
              {...TOOLTIP_PROPS}
              cursor={{ fill: "var(--chart-grid)", opacity: 0.4 }}
              itemStyle={{ color: "var(--chart-tooltip-label)" }}
              formatter={(_v, _n, item) => {
                const m = item.payload as ActualVsPlanMonth;
                return [m.total.text + (m.complete ? "" : ` (${labels.running})`), labels.actual];
              }}
            />
            <ReferenceLine
              y={planTotal.value}
              stroke={CHART.ink}
              strokeWidth={2}
              strokeDasharray="4 3"
              label={{ value: `${labels.plan} ${planTotal.text}`, position: "insideTopRight", fill: "var(--chart-tooltip-label)", fontSize: 11 }}
            />
            <Bar dataKey="value" radius={[4, 4, 0, 0]} maxBarSize={36} onClick={(d) => setSelected((d as unknown as ActualVsPlanMonth).month)} cursor="pointer">
              {chartData.map((m) => (
                <Cell
                  key={m.month}
                  fill={CHART.actual}
                  fillOpacity={m.complete ? (selected === AVERAGE || selected === m.month ? 1 : 0.45) : 0.3}
                  stroke={selected === m.month ? CHART.ink : "none"}
                  strokeWidth={selected === m.month ? 1.5 : 0}
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      <div role="group" aria-label={labels.chooser} className="flex flex-wrap gap-2">
        {chip(AVERAGE, labels.average.replace("{count}", String(completeMonthCount)))}
        {[...months].reverse().map((m) => chip(m.month, m.complete ? m.label : `${m.label} · ${labels.running}`))}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full table-fixed text-body-md min-w-[420px]">
          <colgroup>
            <col />
            <col className="w-[6.5rem] md:w-32" />
            <col className="w-[6.5rem] md:w-32" />
            <col className="w-[6.5rem] md:w-32" />
          </colgroup>
          <thead>
            <tr className="text-label-sm text-on-surface-variant border-b border-outline-variant">
              <th scope="col" className="py-2 pr-3 text-left font-normal">{labels.category}</th>
              <th scope="col" className="py-2 pr-3 text-right font-normal">{labels.plan}</th>
              <th scope="col" className="py-2 pr-3 text-right font-normal">
                {labels.actual}
                {selected !== AVERAGE && selectedMonth && !selectedMonth.complete ? ` (${labels.running})` : ""}
              </th>
              <th scope="col" className="py-2 text-right font-normal">{labels.deviation}</th>
            </tr>
          </thead>
          <tbody className="font-mono text-[13px] md:text-body-md">
            {rows.map((row) => {
              const actual = actualOf(row);
              const isOpen = expanded === row.category;
              const drill = selected === AVERAGE ? row.drill.average : (row.drill.byMonth[selected] ?? { lines: [], more: 0 });
              return [
                <tr key={row.category} className="border-b border-outline-variant">
                  <th scope="row" className="py-1.5 pr-3 text-left font-sans font-normal text-on-surface">
                    <button
                      type="button"
                      onClick={() => setExpanded(isOpen ? undefined : row.category)}
                      aria-expanded={isOpen}
                      aria-label={`${labels.showMovements}: ${row.label}`}
                      className="flex items-center gap-1.5 w-full min-w-0 text-left hover:text-primary"
                    >
                      <span aria-hidden className="font-mono text-on-surface-variant w-3 shrink-0">{isOpen ? "−" : "+"}</span>
                      <span className="truncate" title={row.label}>{row.label}</span>
                    </button>
                  </th>
                  <td className="py-1.5 pr-3 text-right text-on-surface-variant">
                    {row.plan.value === 0 ? <span className="font-sans text-label-sm">{labels.unplanned}</span> : row.plan.text}
                  </td>
                  <td className="py-1.5 pr-3 text-right text-on-surface">{actual.text}</td>
                  <td className="py-1.5 text-right">{deviation(actual.value, row.plan.value)}</td>
                </tr>,
                isOpen ? (
                  <tr key={`${row.category}-drill`} className="border-b border-outline-variant bg-surface-container-low">
                    <td colSpan={4} className="py-2 px-3">
                      {selected === AVERAGE ? <p className="font-sans text-label-sm text-on-surface-variant mb-1">{labels.averageDrill}</p> : null}
                      {drill.lines.length === 0 ? (
                        <p className="font-sans text-label-sm text-on-surface-variant">{labels.none}</p>
                      ) : (
                        <ul className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 text-[12px] md:text-label-sm">
                          {drill.lines.map((line, i) => (
                            <li key={i} className="contents">
                              <span className="font-sans text-on-surface truncate" title={line.label}>{line.label}</span>
                              <span className="text-right text-on-surface">{line.amount}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                      {drill.more > 0 ? (
                        <p className="font-sans text-label-sm text-on-surface-variant mt-1">{labels.more.replace("{count}", String(drill.more))}</p>
                      ) : null}
                    </td>
                  </tr>
                ) : null,
              ];
            })}
            <tr className="font-semibold">
              <th scope="row" className="py-2 pr-3 text-left font-sans text-on-surface">{labels.total}</th>
              <td className="py-2 pr-3 text-right text-on-surface">{planTotal.text}</td>
              <td className="py-2 pr-3 text-right text-on-surface">{totalActual.text}</td>
              <td className="py-2 text-right">{deviation(totalActual.value, planTotal.value)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
