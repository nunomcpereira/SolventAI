"use client";

import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AXIS_PROPS, LEGEND_PROPS, TOOLTIP_PROPS, compactTick } from "../charts/chartTheme.js";

export interface IncomeHistoryPoint {
  year: string;
  gross: number;
  /** Null when net can't be estimated. */
  net: number | null;
  grossText: string;
  netText: string;
  monthsText: string;
}

const GROSS = "var(--chart-cat-1)";
const NET = "var(--chart-cat-2)";

/** Average monthly gross and net pay per year: one axis, same unit, so grouped bars. */
export function IncomeHistoryChart({
  points,
  labels,
}: {
  points: IncomeHistoryPoint[];
  labels: { gross: string; net: string; chartLabel: string };
}) {
  return (
    <div role="img" aria-label={labels.chartLabel} className="h-[260px] w-full min-w-0">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barGap={2} barCategoryGap="20%">
          <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
          <XAxis dataKey="year" {...AXIS_PROPS} interval="preserveStartEnd" />
          <YAxis {...AXIS_PROPS} tickFormatter={compactTick} width={44} />
          <Tooltip
            {...TOOLTIP_PROPS}
            cursor={{ fill: "var(--chart-grid)", opacity: 0.4 }}
            itemStyle={{ color: "var(--chart-tooltip-label)" }}
            labelFormatter={(label, payload) => {
              const p = payload?.[0]?.payload as IncomeHistoryPoint | undefined;
              return p ? `${label} · ${p.monthsText}` : String(label);
            }}
            formatter={(_v, name, item) => {
              const p = item.payload as IncomeHistoryPoint;
              return [name === "gross" ? p.grossText : p.netText, name === "gross" ? labels.gross : labels.net];
            }}
          />
          <Legend {...LEGEND_PROPS} iconType="square" formatter={(value) => <span style={{ color: "var(--chart-tooltip-label)" }}>{value === "gross" ? labels.gross : labels.net}</span>} />
          <Bar dataKey="gross" name="gross" fill={GROSS} radius={[4, 4, 0, 0]} maxBarSize={22} />
          <Bar dataKey="net" name="net" fill={NET} radius={[4, 4, 0, 0]} maxBarSize={22} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
