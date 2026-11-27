import { type ReactNode } from "react";
import { type SalaryInsights } from "../../engine/payslips/salaryInsights.js";
import { localeFor } from "../../lib/format.js";
import { BenchmarkChart, type BenchmarkPoint } from "./BenchmarkChart.js";

export type InsightsLabels = Record<
  | "title"
  | "subtitle"
  | "projectedNet"
  | "yearNet"
  | "perMonthBase"
  | "perMonth"
  | "nominalGrowth"
  | "fromTo"
  | "realGain"
  | "afterInflation"
  | "totalNet"
  | "keyTitle"
  | "keyReal"
  | "keyRealNegative"
  | "keyMultiples"
  | "keyIt"
  | "keyHousing"
  | "keyRents"
  | "portugalTitle"
  | "you"
  | "avgWage"
  | "minWage"
  | "chartLabel"
  | "multiples"
  | "growthTable"
  | "year"
  | "nominal"
  | "inflation"
  | "real"
  | "housingTitle"
  | "housingYears"
  | "housePrices"
  | "rents"
  | "food"
  | "energy"
  | "yourPay"
  | "projectionsTitle"
  | "conservative"
  | "base"
  | "optimistic"
  | "fireTitle"
  | "fireRow"
  | "fireNever"
  | "fireNote"
  | "debtTitle"
  | "debtSummary"
  | "debtRow"
  | "debtNever"
  | "debtNote"
  | "debtBonus"
  | "debtBonusNever"
  | "debtBonusNote"
  | "taxTitle"
  | "taxGross"
  | "taxWithheld"
  | "taxResult"
  | "taxTotals"
  | "taxNote"
  | "sources",
  string
>;

const SECTION = "flex flex-col gap-stack-sm border-t border-outline-variant pt-stack-md";
const H3 = "text-label-md font-semibold text-on-surface uppercase tracking-wide";

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? `{${k}}`);
}

export function SalaryInsightsPanel({ insights, labels: t, lang }: { insights: SalaryInsights; labels: InsightsLabels; lang: string }) {
  const locale = localeFor(lang);
  const money = (v: number) => new Intl.NumberFormat(locale, { style: "currency", currency: insights.currency, maximumFractionDigits: 0 }).format(v);
  const compact = (v: number) =>
    new Intl.NumberFormat(locale, { style: "currency", currency: insights.currency, notation: "compact", maximumFractionDigits: 0 }).format(v);
  const pct = (v: number, signed = true) => {
    const text = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(Math.abs(v));
    return signed ? (v > 0 ? `+${text}` : v < 0 ? `−${text}` : text) : text;
  };
  const pct1 = (v: number) => {
    const text = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1, minimumFractionDigits: 1 }).format(Math.abs(v));
    return v > 0 ? `+${text}` : v < 0 ? `−${text}` : text;
  };
  const times = (v: number) => `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(v)}×`;
  const yrs = (v: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(v);

  const { current, growth, housing, itMarket, debt, fire, tax } = insights;
  const latestBench = [...insights.years].reverse().find((y) => y.multipleOfMinWage !== undefined && y.multipleOfAvgWage !== undefined && !y.projected);

  const key: ReactNode[] = [];
  if (growth) {
    key.push(fill(t.keyReal, { from: String(growth.fromYear), to: String(growth.toYear), nominal: pct(growth.nominal), inflation: pct(growth.inflation, false), real: pct(growth.real) }));
    if (growth.negativeRealYears.length > 0) key.push(fill(t.keyRealNegative, { years: growth.negativeRealYears.join(", ") }));
  }
  if (latestBench)
    key.push(fill(t.keyMultiples, { year: String(latestBench.year), min: times(latestBench.multipleOfMinWage!), avg: times(latestBench.multipleOfAvgWage!) }));
  if (itMarket) key.push(fill(t.keyIt, { from: String(itMarket.fromYear), you: pct(itMarket.you - 1), market: pct(itMarket.market - 1) }));
  if (housing) {
    key.push(
      fill(t.keyHousing, {
        from: String(housing.fromYear),
        to: String(housing.toYear),
        prices: pct(housing.housePrices),
        you0: yrs(housing.you[0]),
        you1: yrs(housing.you[1]),
        avg0: yrs(housing.avgWorker[0]),
        avg1: yrs(housing.avgWorker[1]),
      }),
    );
    key.push(fill(t.keyRents, { rents: pct(housing.rents), pay: pct(housing.yourPay) }));
  }

  const points: BenchmarkPoint[] = insights.years
    .filter((y) => y.avgWageNet !== undefined || y.minWageNet !== undefined)
    .map((y) => ({
      year: String(y.year),
      you: Math.round(y.monthlyNet),
      avg: y.avgWageNet !== undefined ? Math.round(y.avgWageNet) : null,
      min: y.minWageNet !== undefined ? Math.round(y.minWageNet) : null,
      youText: money(y.monthlyNet),
      avgText: y.avgWageNet !== undefined ? money(y.avgWageNet) : "—",
      minText: y.minWageNet !== undefined ? money(y.minWageNet) : "—",
    }));
  const growthRows = insights.years.filter((y) => y.nominalGrowth !== undefined).reverse();

  return (
    <aside aria-labelledby="insights-title" className="bg-surface-container-lowest border border-outline-variant rounded-sm p-4 md:p-6 flex flex-col gap-stack-md">
      <div>
        <h2 id="insights-title" className="text-headline-sm text-on-surface">{t.title}</h2>
        <p className="text-label-md text-on-surface-variant mt-1">{t.subtitle}</p>
      </div>

      <dl className="grid grid-cols-2 gap-3">
        {current ? (
          <Kpi label={fill(current.projected ? t.projectedNet : t.yearNet, { year: String(current.year) })} value={money(current.annualNet)}>
            {current.baseMonthlyNet !== undefined
              ? fill(t.perMonthBase, { avg: money(current.monthlyNet), base: money(current.baseMonthlyNet) })
              : fill(t.perMonth, { avg: money(current.monthlyNet) })}
          </Kpi>
        ) : null}
        {growth ? (
          <>
            <Kpi label={fill(t.nominalGrowth, { from: String(growth.fromYear), to: String(growth.toYear) })} value={pct(growth.nominal)}>
              {fill(t.fromTo, { from: money(growth.fromMonthly), to: money(growth.toMonthly) })}
            </Kpi>
            <Kpi label={t.realGain} value={pct(growth.real)}>
              {fill(t.afterInflation, { inflation: pct(growth.inflation, false) })}
            </Kpi>
          </>
        ) : null}
        <Kpi label={fill(t.totalNet, { from: String(insights.total.fromYear), to: String(insights.total.toYear) })} value={compact(insights.total.net)}>
          {money(insights.total.net)}
        </Kpi>
      </dl>

      {key.length > 0 ? (
        <section className={SECTION} aria-label={t.keyTitle}>
          <h3 className={H3}>{t.keyTitle}</h3>
          <ul className="flex flex-col gap-2 text-body-md text-on-surface list-disc pl-5">
            {key.map((k, i) => (
              <li key={i}>{k}</li>
            ))}
          </ul>
        </section>
      ) : null}

      {points.length > 1 ? (
        <section className={SECTION} aria-label={t.portugalTitle}>
          <h3 className={H3}>{t.portugalTitle}</h3>
          <BenchmarkChart points={points} labels={{ you: t.you, avg: t.avgWage, min: t.minWage, chartLabel: t.chartLabel }} />
          {latestBench ? (
            <p className="text-label-md text-on-surface-variant">
              {fill(t.multiples, { year: String(latestBench.year), min: times(latestBench.multipleOfMinWage!), avg: times(latestBench.multipleOfAvgWage!) })}
            </p>
          ) : null}
          {growthRows.length > 0 ? (
            <details className="text-label-sm">
              <summary className="cursor-pointer text-on-surface-variant hover:text-on-surface">{t.growthTable}</summary>
              <table className="mt-2 w-full font-mono text-[12px]">
                <thead>
                  <tr className="text-on-surface-variant">
                    <th scope="col" className="text-left font-normal py-1">{t.year}</th>
                    <th scope="col" className="text-right font-normal">{t.nominal}</th>
                    <th scope="col" className="text-right font-normal">{t.inflation}</th>
                    <th scope="col" className="text-right font-normal">{t.real}</th>
                  </tr>
                </thead>
                <tbody>
                  {growthRows.map((y) => (
                    <tr key={y.year} className="border-t border-outline-variant text-on-surface">
                      <th scope="row" className="text-left font-normal py-1">{y.year}{y.projected ? "*" : ""}</th>
                      <td className="text-right">{pct1(y.nominalGrowth!)}</td>
                      <td className="text-right">{y.inflation !== undefined ? pct1(y.inflation) : "—"}</td>
                      <td className={`text-right ${y.realGrowth !== undefined && y.realGrowth < 0 ? "text-status-danger" : ""}`}>
                        {y.realGrowth !== undefined ? pct1(y.realGrowth) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          ) : null}
        </section>
      ) : null}

      {housing ? (
        <section className={SECTION} aria-label={t.housingTitle}>
          <h3 className={H3}>{t.housingTitle}</h3>
          <p className="text-body-md text-on-surface">
            {fill(t.housingYears, {
              from: String(housing.fromYear),
              to: String(housing.toYear),
              you0: yrs(housing.you[0]),
              you1: yrs(housing.you[1]),
              avg0: yrs(housing.avgWorker[0]),
              avg1: yrs(housing.avgWorker[1]),
            })}
          </p>
          <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 text-body-md">
            {(
              [
                [t.housePrices, housing.housePrices],
                [t.rents, housing.rents],
                [t.food, housing.food],
                [t.energy, housing.energy],
                [t.yourPay, housing.yourPay],
              ] as const
            ).map(([label, value], i) => (
              <div key={label} className={`contents ${i === 4 ? "font-semibold" : ""}`}>
                <dt className="text-on-surface">{label}</dt>
                <dd className="font-mono text-right text-on-surface">{pct(value)}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}

      {tax ? (
        <section className={SECTION} aria-label={t.taxTitle}>
          <h3 className={H3}>{t.taxTitle}</h3>
          <table className="w-full font-mono text-[12px] md:text-label-md">
            <thead>
              <tr className="text-on-surface-variant font-sans">
                <th scope="col" className="text-left font-normal py-1">{t.year}</th>
                <th scope="col" className="text-right font-normal">{t.taxGross}</th>
                <th scope="col" className="text-right font-normal">{t.taxWithheld}</th>
                <th scope="col" className="text-right font-normal">{t.taxResult}</th>
              </tr>
            </thead>
            <tbody>
              {[...tax.rows].reverse().map((r) => (
                <tr key={r.year} className="border-t border-outline-variant text-on-surface">
                  <th scope="row" className="text-left font-normal py-1">{r.year}</th>
                  <td className="text-right">{compact(r.gross)}</td>
                  <td className="text-right">{pct(r.withheldRate, false)}</td>
                  <td className={`text-right ${r.result !== undefined && r.result < 0 ? "text-status-danger" : ""}`}>
                    {r.result === undefined ? "—" : `${r.result > 0 ? "+" : r.result < 0 ? "−" : ""}${money(Math.abs(r.result))}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-label-md text-on-surface">{fill(t.taxTotals, { refunds: money(tax.refunds), payments: money(tax.payments) })}</p>
          <p className="text-label-sm text-on-surface-variant">{t.taxNote}</p>
        </section>
      ) : null}

      <section className={SECTION} aria-label={t.projectionsTitle}>
        <h3 className={H3}>{t.projectionsTitle}</h3>
        <table className="w-full font-mono text-[12px] md:text-label-md">
          <thead>
            <tr className="text-on-surface-variant font-sans">
              <th scope="col" className="text-left font-normal py-1">{t.year}</th>
              <th scope="col" className="text-right font-normal">{t.conservative}</th>
              <th scope="col" className="text-right font-normal">{t.base}</th>
              <th scope="col" className="text-right font-normal">{t.optimistic}</th>
            </tr>
          </thead>
          <tbody>
            {insights.projections.map((p) => (
              <tr key={p.year} className="border-t border-outline-variant text-on-surface">
                <th scope="row" className="text-left font-normal py-1">{p.year}</th>
                <td className="text-right">{compact(p.conservative)}</td>
                <td className="text-right font-semibold">{compact(p.base)}</td>
                <td className="text-right">{compact(p.optimistic)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {fire ? (
        <section className={SECTION} aria-label={t.fireTitle}>
          <h3 className={H3}>{t.fireTitle}</h3>
          <ul className="flex flex-col gap-1 text-body-md text-on-surface">
            {fire.options.map((o) => (
              <li key={o.savingsRate}>
                {o.years !== undefined
                  ? fill(t.fireRow, { rate: pct(o.savingsRate, false), saving: money(o.monthlySaving), years: yrs(o.years), target: compact(o.target) })
                  : fill(t.fireNever, { rate: pct(o.savingsRate, false) })}
              </li>
            ))}
          </ul>
          <p className="text-label-sm text-on-surface-variant">{fill(t.fireNote, { net: money(fire.monthlyNet) })}</p>
        </section>
      ) : null}

      {debt ? (
        <section className={SECTION} aria-label={t.debtTitle}>
          <h3 className={H3}>{t.debtTitle}</h3>
          <p className="text-body-md text-on-surface">
            {fill(t.debtSummary, { outstanding: money(debt.outstanding), payment: money(debt.monthlyPayment), rate: pct1(debt.annualRate).replace("+", "") })}
          </p>
          <ul className="flex flex-col gap-1 text-body-md text-on-surface">
            {debt.payoff.map((p) => (
              <li key={p.monthly}>
                {p.years !== undefined
                  ? fill(t.debtRow, { monthly: money(p.monthly), share: p.shareOfNet !== undefined ? pct(p.shareOfNet, false) : "—", years: yrs(p.years) })
                  : fill(t.debtNever, { monthly: money(p.monthly) })}
              </li>
            ))}
          </ul>
          {debt.withBonus ? (
            <div className="flex flex-col gap-1 border-l-2 border-primary pl-3">
              <p className="text-body-md text-on-surface">
                {fill(debt.withBonus.years !== undefined ? t.debtBonus : t.debtBonusNever, {
                  amount: money(debt.withBonus.amount),
                  month: new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2000, debt.withBonus.month - 1, 15))),
                  years: debt.withBonus.years !== undefined ? yrs(debt.withBonus.years) : "—",
                  baseline: debt.withBonus.baselineYears !== undefined ? yrs(debt.withBonus.baselineYears) : "—",
                  saved: money(Math.max(0, debt.withBonus.interestSaved)),
                })}
              </p>
              <p className="text-label-sm text-on-surface-variant">{t.debtBonusNote}</p>
            </div>
          ) : null}
          <p className="text-label-sm text-on-surface-variant">{t.debtNote}</p>
        </section>
      ) : null}

      <p className="text-label-sm text-on-surface-variant border-t border-outline-variant pt-stack-sm">{t.sources}</p>
    </aside>
  );
}

function Kpi({ label, value, children }: { label: string; value: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 border border-outline-variant rounded-sm p-3">
      <dt className="text-label-sm text-on-surface-variant">{label}</dt>
      <dd className="font-mono text-headline-sm text-on-surface">{value}</dd>
      <dd className="text-label-sm text-on-surface-variant">{children}</dd>
    </div>
  );
}
