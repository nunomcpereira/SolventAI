import Link from "next/link";
import { type MonthlySummaryView } from "../../lib/services/bankImportService.js";

export interface MonthlySummaryLabels {
  title: string;
  previous: string;
  next: string;
  income: string;
  spending: string;
  loans: string;
  saved: string;
  net: string;
  ofIncome: string;
  usual: string;
  plan: string;
  biggestChanges: string;
  noChanges: string;
  pending: string;
  review: string;
  basis: string;
}

/**
 * A month of real money from the imported statements: in, spent, paid on loans, put
 * aside and what stayed, against the usual month (up to 12 before) and the plan, the
 * categories that moved most, and recurring movements not in the plan yet.
 */
export function MonthlySummaryCard({
  view,
  labels,
  monthLabel,
  money,
  categoryLabel,
  hrefFor,
}: {
  view: MonthlySummaryView;
  labels: MonthlySummaryLabels;
  monthLabel: (month: string) => string;
  money: (amount: number) => string;
  categoryLabel: (category: string) => string;
  hrefFor: (month: string) => string;
}) {
  const { summary: s, months } = view;
  const index = months.indexOf(s.month);
  const previous = index > 0 ? months[index - 1] : undefined;
  const next = index >= 0 && index < months.length - 1 ? months[index + 1] : undefined;
  const signed = (n: number) => `${n > 0 ? "+" : ""}${money(n)}`;
  const vsUsual = (actual: number, usual: number | undefined, higherIsBetter: boolean) => {
    if (usual === undefined) return null;
    const diff = actual - usual;
    const good = higherIsBetter ? diff >= 0 : diff <= 0;
    return (
      <span className={`block text-label-sm ${Math.abs(diff) < 1 ? "text-on-surface-variant" : good ? "text-status-healthy" : "text-status-danger"}`}>
        {labels.usual.replace("{amount}", money(usual))} ({signed(diff)})
      </span>
    );
  };
  const figure = (label: string, value: string, extra?: React.ReactNode, tone?: string) => (
    <div className="py-3 pr-3 min-w-0">
      <h4 className="eyebrow">{label}</h4>
      <p className={`figure mt-1 text-[19px] leading-tight ${tone ?? "text-on-surface"}`}>{value}</p>
      {extra}
    </div>
  );
  return (
    <section className="bg-surface-container-lowest border border-outline-variant rounded-sm p-6 md:p-8 flex flex-col gap-4" data-testid="monthly-summary" aria-labelledby="monthly-summary-title">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h2 id="monthly-summary-title" className="text-headline-sm text-on-surface">
          {labels.title.replace("{month}", monthLabel(s.month))}
        </h2>
        <div className="flex items-center gap-2">
          {previous ? (
            <Link href={hrefFor(previous)} scroll={false} className="text-label-md text-primary underline underline-offset-4" aria-label={labels.previous}>
              ‹ {monthLabel(previous)}
            </Link>
          ) : null}
          {next ? (
            <Link href={hrefFor(next)} scroll={false} className="text-label-md text-primary underline underline-offset-4" aria-label={labels.next}>
              {monthLabel(next)} ›
            </Link>
          ) : null}
        </div>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-5 gap-x-4 border-y border-outline-variant">
        {figure(labels.income, money(s.income), vsUsual(s.income, s.usual?.income, true))}
        {figure(
          labels.spending,
          money(s.spending),
          <>
            {vsUsual(s.spending, s.usual?.spending, false)}
            {s.plannedSpending !== undefined ? (
              <span className="block text-label-sm text-on-surface-variant">{labels.plan.replace("{amount}", money(s.plannedSpending))}</span>
            ) : null}
          </>,
        )}
        {figure(labels.loans, money(s.loans))}
        {figure(labels.saved, money(s.saved))}
        {figure(
          labels.net,
          money(s.net),
          <>
            {s.savingsRate !== undefined ? (
              <span className="block text-label-sm text-on-surface-variant">{labels.ofIncome.replace("{percent}", String(Math.round(s.savingsRate * 100)))}</span>
            ) : null}
            {vsUsual(s.net, s.usual?.net, true)}
          </>,
          s.net < 0 ? "text-status-danger" : "text-status-healthy",
        )}
      </div>
      <div>
        <h3 className="text-label-md text-on-surface font-semibold mb-2">{labels.biggestChanges}</h3>
        {s.topChanges.length === 0 ? (
          <p className="text-body-sm text-on-surface-variant">{labels.noChanges}</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {s.topChanges.map((c) => (
              <li key={c.category} className="flex justify-between gap-3 text-body-sm">
                <span className="text-on-surface">{categoryLabel(c.category)}</span>
                <span className="text-on-surface-variant tabular-nums">
                  {money(c.actual)} · {labels.usual.replace("{amount}", money(c.usual))}{" "}
                  <span className={c.change > 0 ? "text-status-danger" : "text-status-healthy"}>({signed(c.change)})</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {view.pendingProposals > 0 ? (
        <p className="text-body-sm text-on-surface">
          {labels.pending.replace("{count}", String(view.pendingProposals))}{" "}
          <a href="#proposals" className="text-primary underline underline-offset-4">
            {labels.review}
          </a>
        </p>
      ) : null}
      <p className="text-label-sm text-on-surface-variant">{labels.basis.replace("{months}", String(s.usual?.months ?? 0))}</p>
    </section>
  );
}
