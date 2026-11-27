import { notFound } from "next/navigation";
import Link from "next/link";
import { SUPPORTED_LANGUAGES, type Language } from "../../../lib/i18n/locales.js";
import { getDictionary, type Dictionary } from "../../../lib/i18n/getDictionary.js";
import { getIncomeView, type IncomeView, type StoredPayslip } from "../../../lib/services/payslipService.js";
import { listAccounts } from "../../../lib/services/accountsService.js";
import { formatDate, formatMoney, localeFor } from "../../../lib/format.js";
import { Money } from "../../../engine/money/money.js";
import { IncomeHistoryChart, type IncomeHistoryPoint } from "../../../components/income/IncomeHistoryChart.js";
import { IncomeHistoryTable, type IncomeYearRow } from "../../../components/income/IncomeHistoryTable.js";
import { applySalaryAction, excludePayslipAction, includePayslipAction, rescanPayslipsAction } from "./actions.js";

function isSupportedLanguage(value: string): value is Language {
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(value);
}

type SearchParams = Record<string, string | string[] | undefined>;
const param = (sp: SearchParams, key: string) => (typeof sp[key] === "string" ? (sp[key] as string) : undefined);

type T = Dictionary["income"];

const CARD = "bg-surface-container-lowest border border-outline-variant rounded-sm p-4 md:p-6 flex flex-col gap-stack-md";
const BUTTON_SECONDARY =
  "text-label-md px-3 py-2 rounded-sm border border-outline-variant text-on-surface hover:border-primary hover:text-primary transition-colors";

/** "novembro de 2026": the month a payslip pays for. */
const monthLabel = (period: string, lang: string) =>
  new Intl.DateTimeFormat(localeFor(lang), { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${period}-15T12:00:00Z`));

function percent(value: number, lang: string, signed = false): string {
  const text = new Intl.NumberFormat(localeFor(lang), { style: "percent", maximumFractionDigits: 1, minimumFractionDigits: 1 }).format(Math.abs(value));
  if (!signed) return text;
  return value > 0 ? `+${text}` : value < 0 ? `−${text}` : text;
}

export default async function IncomePage({ params, searchParams }: { params: Promise<{ lang: string }>; searchParams: Promise<SearchParams> }) {
  const { lang } = await params;
  if (!isSupportedLanguage(lang)) notFound();
  const sp = await searchParams;
  const dict = getDictionary(lang);
  const t = dict.income;
  const [view, accounts] = await Promise.all([getIncomeView(), listAccounts()]);
  const accountName = new Map(accounts.map((a) => [a.id, a.name]));

  const error = param(sp, "error");
  const notice = param(sp, "salary")
    ? t.salaryApplied
    : param(sp, "scanned")
      ? t.scanned
      : param(sp, "excluded")
        ? t.excludedNotice
        : param(sp, "included")
          ? t.includedNotice
          : undefined;

  return (
    <div className="flex flex-col gap-stack-lg w-full max-w-4xl">
      <div className="page-head border-b border-on-surface pb-5">
        <h1 className="text-display-lg-mobile md:text-display-lg text-on-surface">{t.title}</h1>
        <p className="text-body-lg text-on-surface-variant mt-stack-sm max-w-2xl">{t.subtitle}</p>
      </div>

      {error ? (
        <div role="alert" className="flex items-start gap-2 text-status-danger bg-status-danger/10 border border-status-danger rounded-lg px-4 py-3">
          <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>error</span>
          <p className="text-label-md">{(t.errors as Record<string, string>)[error] ?? t.errors.generic}</p>
        </div>
      ) : null}
      {notice && !error ? (
        <div role="status" className="flex items-start gap-2 text-status-healthy bg-status-healthy/10 border border-status-healthy rounded-lg px-4 py-3">
          <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>task_alt</span>
          <p className="text-label-md">{notice}</p>
        </div>
      ) : null}

      <FolderCard view={view} t={t} lang={lang} />

      {view.history ? (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-stack-lg">
            <LatestCard payslips={view.latest} t={t} lang={lang} />
            <SalaryCard view={view} t={t} lang={lang} accountName={accountName} />
          </div>
          <HistoryCard view={view} t={t} lang={lang} />
        </>
      ) : view.folder ? (
        <p className="text-body-md text-on-surface-variant">{t.empty}</p>
      ) : null}
    </div>
  );
}

function FolderCard({ view, t, lang }: { view: IncomeView; t: T; lang: string }) {
  const review = view.counts.mismatch + view.counts.unreadable;
  const settingsLink = (
    <Link href={`/${lang}/settings#payslips`} className="text-label-md text-primary underline underline-offset-4">
      {t.changeFolder}
    </Link>
  );
  if (!view.folder) {
    return (
      <section className={CARD} aria-labelledby="folder-title">
        <h2 id="folder-title" className="text-headline-sm text-on-surface">{t.folderTitle}</h2>
        <p className="text-body-md text-on-surface-variant">{t.noFolder}</p>
        <div>{settingsLink}</div>
      </section>
    );
  }
  return (
    <section className={CARD} aria-labelledby="folder-title">
      <h2 id="folder-title" className="text-headline-sm text-on-surface">{t.folderTitle}</h2>
      <p className="font-mono text-body-md text-on-surface break-all">{view.folder}</p>
      <form action={rescanPayslipsAction.bind(null, lang)} className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button type="submit" className={BUTTON_SECONDARY}>{t.rescan}</button>
        {settingsLink}
      </form>
      <div className="flex flex-col gap-2 border-t border-outline-variant pt-stack-sm">
        <p className="text-label-md text-on-surface">
          {t.summary.replace("{ok}", String(view.counts.ok))}
          {review > 0 ? ` · ${t.review.replace("{count}", String(review))}` : ""}
          {view.lastScanAt ? <span className="text-on-surface-variant"> · {t.lastScan.replace("{date}", formatDate(view.lastScanAt.slice(0, 10), lang))}</span> : null}
        </p>
        {view.problems.length > 0 ? (
          <details className="text-label-sm">
            <summary className="cursor-pointer text-on-surface-variant hover:text-on-surface">
              {t.problemsTitle} ({view.problems.length})
            </summary>
            <ul className="mt-2 flex flex-col gap-1">
              {view.problems.map((p) => (
                <li key={p.filePath} className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto] gap-x-4">
                  <span className="font-mono text-on-surface truncate" title={p.filePath}>{p.filePath}</span>
                  <span className="text-on-surface-variant">
                    {t.statuses[p.status]}
                    {p.status === "duplicate" && p.detail
                      ? ` · ${t.duplicateOf.replace("{file}", p.detail)}`
                      : p.detail
                        ? ` · ${(t.reasons as Record<string, string>)[p.detail] ?? p.detail}`
                        : ""}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        {view.excluded.length > 0 ? (
          <details className="text-label-sm">
            <summary className="cursor-pointer text-on-surface-variant hover:text-on-surface">
              {t.excludedTitle} ({view.excluded.length})
            </summary>
            <ul className="mt-2 flex flex-col gap-1">
              {view.excluded.map((p) => (
                <li key={p.fileId} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4">
                  <span className="font-mono text-on-surface truncate" title={p.filePath}>
                    {p.period ? `${monthLabel(p.period, lang)} · ` : ""}
                    {p.filePath}
                  </span>
                  <form action={includePayslipAction.bind(null, lang)}>
                    <input type="hidden" name="fileId" value={p.fileId} />
                    <button type="submit" className="text-primary underline underline-offset-4">{t.restore}</button>
                  </form>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>
    </section>
  );
}

function sum(payslips: readonly StoredPayslip[], pick: (p: StoredPayslip) => Money, currency: string): Money {
  return payslips.reduce((s, p) => s.add(pick(p)), Money.zero(currency));
}

function LatestCard({ payslips, t, lang }: { payslips: StoredPayslip[]; t: T; lang: string }) {
  const first = payslips[0];
  if (!first) return null;
  const currency = first.gross.currency;
  const total = (pick: (p: StoredPayslip) => Money) => sum(payslips, pick, currency);
  const irs = total((p) => p.irs);
  const ss = total((p) => p.socialSecurity);
  const pension = total((p) => p.pension);
  const deductions = total((p) => p.deductions);
  const other = deductions.sub(irs).sub(ss).sub(pension);
  const rows: [string, Money, "strong" | "minus" | "plain"][] = [
    [t.gross, total((p) => p.gross), "strong"],
    [t.irs, irs, "minus"],
    [t.socialSecurity, ss, "minus"],
    ...(pension.isZero() ? [] : [[t.pension, pension, "minus"] as [string, Money, "minus"]]),
    ...(other.isZero() ? [] : [[t.otherDeductions, other, "minus"] as [string, Money, "minus"]]),
    [t.netTotal, total((p) => p.netTotal), "strong"],
    ...(total((p) => p.mealCard).isZero() ? [] : [[t.mealCard, total((p) => p.mealCard), "plain"] as [string, Money, "plain"]]),
    [t.netBank, total((p) => p.netBank), "plain"],
  ];
  const lines = payslips.flatMap((p) => p.lines);
  return (
    <section className={CARD} aria-labelledby="latest-title">
      <div>
        <h2 id="latest-title" className="text-headline-sm text-on-surface">{t.latestTitle}</h2>
        <p className="text-label-md text-on-surface-variant mt-1">
          {monthLabel(first.period, lang)}
          {first.employer ? ` · ${first.employer}` : ""}
        </p>
      </div>
      <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1.5 text-body-md">
        {rows.map(([label, amount, style]) => (
          <div key={label} className={`contents ${style === "strong" ? "font-semibold" : ""}`}>
            <dt className={style === "minus" ? "text-on-surface-variant pl-3" : "text-on-surface"}>{label}</dt>
            <dd className={`font-mono text-right ${style === "minus" ? "text-on-surface-variant" : "text-on-surface"}`}>
              {style === "minus" ? "−" : ""}
              {formatMoney(amount, lang)}
            </dd>
          </div>
        ))}
      </dl>
      <details className="text-label-sm">
        <summary className="cursor-pointer text-on-surface-variant hover:text-on-surface">{t.lines} ({lines.length})</summary>
        <ul className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5">
          {lines.map((l, i) => (
            <li key={i} className="contents">
              <span className="text-on-surface truncate" title={l.label}>
                <span className="sr-only">{l.kind === "earning" ? t.earning : t.deduction}: </span>
                {l.label}
              </span>
              <span className="font-mono text-right text-on-surface">
                {l.kind === "deduction" ? "−" : ""}
                {formatMoney(l.amount, lang)}
              </span>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

function SalaryCard({ view, t, lang, accountName }: { view: IncomeView; t: T; lang: string; accountName: Map<string, string> }) {
  const estimate = view.estimate;
  if (!estimate) return null;
  const amount = formatMoney(estimate.netBank, lang);
  const months = estimate.basis.map((p) => monthLabel(p, lang)).join(", ");
  const action = applySalaryAction.bind(null, lang);
  return (
    <section className={CARD} aria-labelledby="salary-title">
      <div>
        <h2 id="salary-title" className="text-headline-sm text-on-surface">{t.salaryTitle}</h2>
        <p className="text-label-md text-on-surface-variant mt-1">{t.salaryEstimate.replace("{months}", months)}</p>
      </div>
      <p className="font-mono text-headline-md text-on-surface">{amount}</p>
      {view.salaryItems.length === 0 ? (
        <form action={action} className="flex flex-col gap-2">
          <p className="text-body-md text-on-surface-variant">{t.salaryNone}</p>
          <div>
            <button type="submit" className={BUTTON_SECONDARY}>{t.salaryCreate.replace("{amount}", amount)}</button>
          </div>
        </form>
      ) : (
        <ul className="flex flex-col gap-3">
          {view.salaryItems.map((item) => {
            const upToDate = item.amount.equals(estimate.netBank) && item.frequency === "monthly";
            return (
              <li key={item.id} className="flex flex-col gap-1.5 border-t border-outline-variant pt-3">
                <p className="text-label-md text-on-surface-variant">
                  {t.salaryCurrent} · {accountName.get(item.accountId) ?? item.accountId}
                </p>
                <p className="font-mono text-body-md text-on-surface">{formatMoney(item.amount, lang)}</p>
                {upToDate ? (
                  <p className="flex items-center gap-1 text-label-md text-status-healthy">
                    <span className="material-symbols-outlined" aria-hidden style={{ fontSize: "16px" }}>check_circle</span>
                    {t.salaryUpToDate}
                  </p>
                ) : (
                  <form action={action}>
                    <input type="hidden" name="incomeId" value={item.id} />
                    <button type="submit" className={BUTTON_SECONDARY}>{t.salaryUpdate.replace("{amount}", amount)}</button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!estimate.mealCard.isZero() ? (
        <p className="text-label-sm text-on-surface-variant">{t.mealCardNote.replace("{amount}", formatMoney(estimate.mealCard, lang))}</p>
      ) : null}
    </section>
  );
}

function HistoryCard({ view, t, lang }: { view: IncomeView; t: T; lang: string }) {
  const years = view.history?.years ?? [];
  const points: IncomeHistoryPoint[] = years.map((y) => ({
    year: String(y.year),
    gross: Number(y.averageMonthlyGross.toDecimalString()),
    net: Number(y.averageMonthlyNet.toDecimalString()),
    grossText: formatMoney(y.averageMonthlyGross, lang),
    netText: formatMoney(y.averageMonthlyNet, lang),
    monthsText: t.monthsCount.replace("{count}", String(y.monthCount)),
  }));
  const rate = (a: Money, b: Money) => (b.isZero() ? 0 : Number(a.minorUnits) / Number(b.minorUnits));
  const filesByPeriod = new Map<string, StoredPayslip[]>();
  for (const p of view.payslips) filesByPeriod.set(p.period, [...(filesByPeriod.get(p.period) ?? []), p]);
  const rows: IncomeYearRow[] = [...years].reverse().map((y) => ({
    year: y.year,
    monthCount: y.monthCount,
    partial: y.monthCount < 10,
    gross: formatMoney(y.averageMonthlyGross, lang),
    net: formatMoney(y.averageMonthlyNet, lang),
    irsRate: percent(y.effectiveIrsRate, lang),
    growth: y.grossGrowth === undefined ? "—" : percent(y.grossGrowth, lang, true),
    totalNet: formatMoney(y.annualizedNet, lang),
    months: (view.history?.months ?? [])
      .filter((m) => m.period.startsWith(`${y.year}-`))
      .reverse()
      .map((m) => ({
        period: m.period,
        label: new Intl.DateTimeFormat(localeFor(lang), { month: "long", timeZone: "UTC" }).format(new Date(`${m.period}-15T12:00:00Z`)),
        gross: formatMoney(m.gross, lang),
        net: formatMoney(m.netTotal, lang),
        irsRate: percent(rate(m.irs, m.gross), lang),
        files: (filesByPeriod.get(m.period) ?? []).map((p) => ({ id: p.fileId, name: p.filePath.split("/").pop() ?? p.filePath })),
      })),
  }));
  return (
    <section className={CARD} aria-labelledby="history-title">
      <div>
        <h2 id="history-title" className="text-headline-sm text-on-surface">{t.historyTitle}</h2>
        <p className="text-label-md text-on-surface-variant mt-1">{t.historySubtitle}</p>
      </div>
      <IncomeHistoryChart points={points} labels={{ gross: t.avgGross, net: t.avgNet, chartLabel: t.chartLabel }} />
      <IncomeHistoryTable
        years={rows}
        grandTotalNet={view.history ? formatMoney(view.history.totalAnnualizedNet, lang) : "—"}
        excludeAction={excludePayslipAction.bind(null, lang)}
        labels={{
          year: t.year,
          months: t.months,
          avgGross: t.avgGross,
          avgNet: t.avgNet,
          effectiveIrs: t.effectiveIrs,
          growth: t.growth,
          showMonths: t.showMonths,
          download: t.download,
          totalNet: t.totalNet,
          exclude: t.exclude,
          grandTotal: t.grandTotal,
          grandTotalHint: t.grandTotalHint,
        }}
      />
    </section>
  );
}
