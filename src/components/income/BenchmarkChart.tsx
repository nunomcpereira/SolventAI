"use client";

import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AXIS_PROPS, LEGEND_PROPS, TOOLTIP_PROPS, compactTick } from "../charts/chartTheme.js";

export interface BenchmarkPoint {
  year: string;
  you: number;
  avg: number | null;
  min: number | null;
  youText: string;
  avgText: string;
  minText: string;
}

const SERIES = [
  { key: "you", color: "var(--chart-cat-1)" },
  { key: "avg", color: "var(--chart-cat-2)" },
  { key: "min", color: "var(--chart-cat-3)" },
] as const;

/** Monthly net pay against Portugal's average and minimum net wage: one axis, same unit. */
export function BenchmarkChart({ points, labels }: { points: BenchmarkPoint[]; labels: { you: string; avg: string; min: string; chartLabel: string } }) {
  const name = (key: string) => (key === "you" ? labels.you : key === "avg" ? labels.avg : labels.min);
  return (
    <div role="img" aria-label={labels.chartLabel} className="h-[200px] w-full min-w-0">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
          <XAxis dataKey="year" {...AXIS_PROPS} interval="preserveStartEnd" />
          <YAxis {...AXIS_PROPS} tickFormatter={compactTick} width={40} />
          <Tooltip
            {...TOOLTIP_PROPS}
            itemStyle={{ color: "var(--chart-tooltip-label)" }}
            formatter={(_v, key, item) => {
              const p = item.payload as BenchmarkPoint;
              return [key === "you" ? p.youText : key === "avg" ? p.avgText : p.minText, name(String(key))];
            }}
          />
          <Legend {...LEGEND_PROPS} iconType="plainline" formatter={(value) => <span style={{ color: "var(--chart-tooltip-label)" }}>{name(String(value))}</span>} />
          {SERIES.map((s) => (
            <Line key={s.key} dataKey={s.key} name={s.key} stroke={s.color} strokeWidth={2} dot={false} activeDot={{ r: 4 }} connectNulls={false} isAnimationActive={false} />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
