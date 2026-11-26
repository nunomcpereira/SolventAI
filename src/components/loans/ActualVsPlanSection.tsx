import Link from "next/link";
import { type Dictionary } from "../../lib/i18n/getDictionary.js";
import { type ActualVsPlanView } from "../../lib/services/bankImportService.js";
import { formatDate, formatMoney, formatMonthTick, localeFor } from "../../lib/format.js";
import { Money } from "../../engine/money/money.js";
import { merchantKey, displayLabel } from "../../engine/bankImport/merchant.js";
import { ActualVsPlanCard, type Figure, type DrillLine } from "./ActualVsPlanCard.js";

const DRILL_LIMIT = 12;

/** Largest movements of one category in one month. */
function monthLines(movements: ActualVsPlanView["movements"], lang: string): { lines: DrillLine[]; more: number } {
  const sorted = [...movements].sort((a, b) => b.amount.compare(a.amount));
  return {
    lines: sorted.slice(0, DRILL_LIMIT).map((m) => ({
      label: `${formatDate(m.date.toString(), lang)} · ${m.description ?? ""}`,
      amount: formatMoney(m.amount, lang),
    })),
    more: Math.max(0, sorted.length - DRILL_LIMIT),
  };
}

/** Largest counterparties of one category over the averaged months, with their monthly average. */
function counterpartyLines(movements: ActualVsPlanView["movements"], monthCount: number, currency: string, lang: string): { lines: DrillLine[]; more: number } {
  const groups = new Map<string, { total: Money; names: string[] }>();
  for (const m of movements) {
    const key = merchantKey(m.description ?? "");
    const g = groups.get(key) ?? { total: Money.zero(currency), names: [] };
    g.total = g.total.add(m.amount);
    g.names.push(m.description ?? "");
    groups.set(key, g);
  }
  const sorted = [...groups.values()].sort((a, b) => b.total.compare(a.total));
  return {
    lines: sorted.slice(0, DRILL_LIMIT).map((g) => ({
      label: `${displayLabel(g.names)} (${g.names.length}×)`,
      amount: formatMoney(monthCount > 0 ? g.total.mulFraction(1n, BigInt(monthCount)) : g.total, lang),
    })),
    more: Math.max(0, sorted.length - DRILL_LIMIT),
  };
}

/** Server side of the "planned vs. actual" card: formats every figure, then hands off to the client card. */
export function ActualVsPlanSection({ view, dict, lang }: { view: ActualVsPlanView; dict: Dictionary; lang: string }) {
  const t = dict.actualVsPlan;
  const categoryNames = dict.importer.categories as Record<string, string>;
  const figure = (m: Money): Figure => ({ value: Number(m.toDecimalString()), text: formatMoney(m, lang) });
  const c = view.comparison;
  const monthOf = (d: { year: number; month: number }) => `${d.year}-${String(d.month).padStart(2, "0")}`;
  const completeMonths = new Set(c?.months.filter((m) => m.complete).map((m) => m.month));
  const drillFor = (category: string) => {
    const ofCategory = view.movements.filter((m) => m.category === category);
    const byMonth: Record<string, { lines: DrillLine[]; more: number }> = {};
    for (const month of c?.months ?? []) {
      byMonth[month.month] = monthLines(ofCategory.filter((m) => monthOf(m.date) === month.month), lang);
    }
    return {
      average: counterpartyLines(ofCategory.filter((m) => completeMonths.has(monthOf(m.date))), c?.completeMonthCount ?? 0, c?.currency ?? "EUR", lang),
      byMonth,
    };
  };

  return (
    <section aria-labelledby="actual-vs-plan-title" className="bg-surface-container-lowest border border-outline-variant rounded-sm p-4 md:p-6">
      <h2 id="actual-vs-plan-title" className="text-headline-sm text-on-surface">
        {t.title}
      </h2>
      {!c ? (
        <p className="text-body-md text-on-surface-variant mt-1">
          {t.noImports}{" "}
          <Link href={`/${lang}/import`} className="text-primary underline">
            {dict.nav.import}
          </Link>
        </p>
      ) : (
        <>
          <p className="text-body-md text-on-surface-variant mt-1 mb-stack-md">
            {t.subtitle
              .replace("{accounts}", view.accountNames.join(", "))
              .replace("{start}", view.historyStart ? formatDate(view.historyStart, lang) : "—")
              .replace("{end}", view.asOf ? formatDate(view.asOf, lang) : "—")}
          </p>
          <ActualVsPlanCard
            months={c.months.map((m) => ({
              month: m.month,
              label: formatMonthTick(`${m.month}-01`, lang),
              complete: m.complete,
              total: figure(m.total),
            }))}
            rows={c.categories.map((cat) => ({
              category: cat.category,
              label: categoryNames[cat.category] ?? cat.category,
              plan: figure(cat.plan),
              average: figure(cat.averageActual),
              months: Object.fromEntries(c.months.flatMap((m) => (m.byCategory[cat.category] ? [[m.month, figure(m.byCategory[cat.category]!)]] : []))),
              drill: drillFor(cat.category),
            }))}
            planTotal={figure(c.planTotal)}
            averageTotal={figure(c.averageActualTotal)}
            completeMonthCount={c.completeMonthCount}
            formatMoney={{ locale: localeFor(lang), currency: c.currency }}
            labels={{
              average: t.average,
              running: t.running,
              category: t.category,
              plan: t.plan,
              actual: t.actual,
              deviation: t.deviation,
              total: t.total,
              unplanned: t.unplanned,
              over: t.over,
              under: t.under,
              chartLabel: t.chartLabel,
              chooser: t.chooser,
              showMovements: t.showMovements,
              averageDrill: t.averageDrill,
              more: t.more,
              none: t.none,
            }}
          />
          <p className="text-label-sm text-on-surface-variant mt-stack-sm">{t.note}</p>
        </>
      )}
    </section>
  );
}
