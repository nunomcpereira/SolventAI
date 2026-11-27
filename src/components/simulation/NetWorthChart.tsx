"use client";

import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AXIS_PROPS, LEGEND_PROPS, TOOLTIP_PROPS, compactTick } from "../charts/chartTheme.js";
import { formatMonthTick } from "../../lib/format.js";
import { type SimulationProjectionPoint } from "../../lib/services/simulationService.js";

/**
 * Net worth (liquidity + assets − debt) month by month, base vs. the selected scenario.
 * One axis, one unit; the scenario line is drawn only when a scenario is selected.
 */
export function NetWorthChart({
  base,
  scenario,
  labels,
  currency,
  lang,
}: {
  base: SimulationProjectionPoint[];
  scenario?: SimulationProjectionPoint[];
  labels: { base: string; scenario: string; chartLabel: string };
  currency: string;
  lang: string;
}) {
  const points = base.map((b, i) => ({
    label: formatMonthTick(b.date, lang),
    base: b.netWorth !== undefined ? Number(b.netWorth) : null,
    ...(scenario?.[i]?.netWorth !== undefined ? { scenario: Number(scenario[i]!.netWorth) } : {}),
  }));
  const format = (v: number) => v.toLocaleString(lang, { style: "currency", currency, maximumFractionDigits: 0 });
  return (
    <div role="img" aria-label={labels.chartLabel} className="h-[220px] w-full min-w-0">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
          <XAxis dataKey="label" {...AXIS_PROPS} interval="preserveStartEnd" />
          <YAxis {...AXIS_PROPS} tickFormatter={compactTick} width={48} domain={["auto", "auto"]} />
          <Tooltip {...TOOLTIP_PROPS} formatter={(v, name) => [format(Number(v)), name]} />
          <Legend {...LEGEND_PROPS} />
          <Line dataKey="base" name={labels.base} stroke="var(--chart-muted)" strokeWidth={2} dot={false} isAnimationActive={false} />
          {scenario ? <Line dataKey="scenario" name={labels.scenario} stroke="var(--chart-accent)" strokeWidth={2.5} dot={false} isAnimationActive={false} /> : null}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
