import { notFound } from "next/navigation";
import Link from "next/link";
import { SUPPORTED_LANGUAGES, type Language } from "../../../lib/i18n/locales.js";
import { getDictionary, type Dictionary } from "../../../lib/i18n/getDictionary.js";
import { updateReminders } from "../../../engine/payslips/updateReminders.js";
import { appTodayIso } from "../../../lib/services/db.js";
import { getIncomeView, hasPayslipPassword, type IncomeView, type StoredPayslip } from "../../../lib/services/payslipService.js";
import { listAccounts } from "../../../lib/services/accountsService.js";
import { formatDate, formatMoney, localeFor } from "../../../lib/format.js";
import { Money } from "../../../engine/money/money.js";
import { IncomeHistoryChart, type IncomeHistoryPoint } from "../../../components/income/IncomeHistoryChart.js";
import { IncomeHistoryTable, type IncomeYearRow } from "../../../components/income/IncomeHistoryTable.js";
import {
  applySalaryAction,
  applyExtraPayAction,
  applyTaxSettlementAction,
  clearCareerStatementAction,
  clearTaxYearsAction,
  excludePayslipAction,
  setPayslipPasswordAction,
  importCareerStatementAction,
  importTaxYearsAction,
  includePayslipAction,
  rescanPayslipsAction,
} from "./actions.js";
import { FileDropZone } from "../../../components/upload/FileDropZone.js";
import { SalaryInsightsPanel } from "../../../components/income/SalaryInsightsPanel.js";
import { getSalaryInsights } from "../../../lib/services/salaryInsightsService.js";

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
  const [view, accounts, hasPassword] = await Promise.all([getIncomeView(), listAccounts(), hasPayslipPassword()]);
  const insights = await getSalaryInsights(view);
  const accountName = new Map(accounts.map((a) => [a.id, a.name]));
  // Time to import a newer year from the Finanças / Social Security portals.
  const reminders = updateReminders(await appTodayIso(), view.taxYears.at(-1)?.year, view.declared.at(-1)?.year);

  const error = param(sp, "error");
  const notice = param(sp, "salary")
    ? t.salaryApplied
    : param(sp, "scanned")
      ? t.scanned
      : param(sp, "ignored")
        ? t.ignoredNotice
      : param(sp, "password")
        ? t.passwordSaved
      : param(sp, "excluded")
        ? t.excludedNotice
        : param(sp, "included")
          ? t.includedNotice
          : param(sp, "career") === "saved"
            ? t.careerSaved
            : param(sp, "career") === "removed"
              ? t.careerRemoved
              : param(sp, "extras")
                ? t.extrasApplied
              : param(sp, "tax") === "saved"
                ? t.taxSaved
                : param(sp, "tax") === "removed"
                  ? t.taxRemoved
                  : undefined;

  return (
    <div data-wide className="grid grid-cols-1 2xl:grid-cols-[minmax(0,56rem)_minmax(22rem,1fr)] gap-x-10 gap-y-stack-lg items-start w-full">
    <div className="flex flex-col gap-stack-lg w-full max-w-4xl min-w-0">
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

      <FolderCard view={view} t={t} lang={lang} hasPassword={hasPassword} />

      {view.history ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-stack-lg">
          <LatestCard payslips={view.latest} t={t} lang={lang} />
          <SalaryCard view={view} t={t} lang={lang} accountName={accountName} />
        </div>
      ) : null}
      {view.extraPay?.months.length || view.taxSettlement ? (
        <ExtrasCard view={view} t={t} lang={lang} accountName={accountName} />
      ) : null}
      {!view.history && view.folder ? <p className="text-body-md text-on-surface-variant">{t.empty}</p> : null}
      {view.summary.years.length > 0 ? <HistoryCard view={view} t={t} lang={lang} /> : null}
      <CareerCard view={view} t={t} lang={lang} upload={dict.upload} {...(reminders.socialSecurity ? { dueYear: reminders.socialSecurity } : {})} />
      <TaxCard view={view} t={t} lang={lang} upload={dict.upload} {...(reminders.tax ? { dueYear: reminders.tax } : {})} />
    </div>
    {insights ? (
      <div className="w-full max-w-4xl 2xl:max-w-none 2xl:sticky 2xl:top-6 2xl:max-h-[calc(100vh-3rem)] 2xl:overflow-y-auto min-w-0">
        <SalaryInsightsPanel insights={insights} labels={t.insights} lang={lang} />
      </div>
    ) : null}
    </div>
  );
}

function FolderCard({ view, t, lang, hasPassword }: { view: IncomeView; t: T; lang: string; hasPassword: boolean }) {
  const locked = view.problems.some((p) => p.detail === "password");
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
                <li key={p.filePath} className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-4" data-testid="payslip-problem">
                  <span className="font-mono text-on-surface truncate" title={p.filePath}>{p.filePath}</span>
                  <span className="text-on-surface-variant">
                    {t.statuses[p.status]}
                    {p.status === "duplicate" && p.detail
                      ? ` · ${t.duplicateOf.replace("{file}", p.detail)}`
                      : p.detail
                        ? ` · ${(t.reasons as Record<string, string>)[p.detail] ?? p.detail}`
                        : ""}
                  </span>
                  {p.fileId ? (
                    <form action={excludePayslipAction.bind(null, lang)}>
                      <input type="hidden" name="fileId" value={p.fileId} />
                      <input type="hidden" name="from" value="folder" />
                      <button type="submit" className="text-primary underline underline-offset-4">{t.ignore}</button>
                    </form>
                  ) : (
                    <span />
                  )}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        {locked || hasPassword ? (
          <form action={setPayslipPasswordAction.bind(null, lang)} className="flex flex-wrap items-end gap-2 text-label-sm" data-testid="payslip-password">
            <label className="flex flex-col gap-1 eyebrow">
              {t.passwordLabel}
              <input
                type="password"
                name="password"
                autoComplete="off"
                placeholder={hasPassword ? "••••••" : ""}
                className="border border-outline-variant rounded-lg px-2 py-1.5 text-body-sm bg-surface-container-lowest focus:outline-none focus:border-primary"
              />
            </label>
            <button type="submit" className={BUTTON_SECONDARY}>{t.passwordSave}</button>
            {hasPassword ? (
              <button type="submit" name="remove" value="1" className="text-status-danger underline underline-offset-4">
                {t.passwordRemove}
              </button>
            ) : null}
            <p className="basis-full text-on-surface-variant">{hasPassword ? t.passwordSet : t.passwordHint}</p>
          </form>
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
  const years = view.summary.years;
  const approx = (text: string, estimated: boolean) => (estimated ? `≈ ${text}` : text);
  const monthsText = (y: (typeof years)[number]) =>
    y.source === "declared"
      ? t.declaredMonths.replace("{days}", String(y.declared?.days ?? 0).replace(".", ","))
      : t.monthsCount.replace("{count}", String(y.payslipMonths));
  const points: IncomeHistoryPoint[] = years.map((y) => ({
    year: String(y.year),
    gross: Number(y.averageMonthlyGross.toDecimalString()),
    net: y.averageMonthlyNet ? Number(y.averageMonthlyNet.toDecimalString()) : null,
    grossText: formatMoney(y.averageMonthlyGross, lang),
    netText: y.averageMonthlyNet ? approx(formatMoney(y.averageMonthlyNet, lang), y.netEstimated) : "—",
    monthsText: monthsText(y),
  }));
  const rate = (a: Money, b: Money) => (b.isZero() ? 0 : Number(a.minorUnits) / Number(b.minorUnits));
  const filesByPeriod = new Map<string, StoredPayslip[]>();
  for (const p of view.payslips) filesByPeriod.set(p.period, [...(filesByPeriod.get(p.period) ?? []), p]);
  const months = (n: number) => new Intl.NumberFormat(localeFor(lang), { maximumFractionDigits: 1 }).format(n);
  const rows: IncomeYearRow[] = [...years].reverse().map((y) => ({
    year: y.year,
    monthCount: y.source === "declared" && y.payslipMonths > 0 ? `${y.payslipMonths}/${months(y.monthsCovered)}` : months(y.monthsCovered),
    partial: y.monthsCovered < 10,
    ...(y.source === "declared"
      ? { declared: { badge: t.declaredBadge, title: t.declaredTitle } }
      : y.source === "tax"
        ? { declared: { badge: t.taxBadge, title: t.taxBadgeTitle } }
        : {}),
    gross: formatMoney(y.averageMonthlyGross, lang),
    net: y.averageMonthlyNet ? approx(formatMoney(y.averageMonthlyNet, lang), y.netEstimated) : "—",
    irsRate: y.effectiveIrsRate === undefined ? "—" : percent(y.effectiveIrsRate, lang),
    growth: y.grossGrowth === undefined ? "—" : percent(y.grossGrowth, lang, true),
    totalNet: y.annualizedNet ? approx(formatMoney(y.annualizedNet, lang), y.netEstimated) : "—",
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
  const anyEstimated = years.some((y) => y.netEstimated);
  return (
    <section className={CARD} aria-labelledby="history-title">
      <div>
        <h2 id="history-title" className="text-headline-sm text-on-surface">{t.historyTitle}</h2>
        <p className="text-label-md text-on-surface-variant mt-1">{t.historySubtitle}</p>
      </div>
      <IncomeHistoryChart points={points} labels={{ gross: t.avgGross, net: t.avgNet, chartLabel: t.chartLabel }} />
      <IncomeHistoryTable
        years={rows}
        grandTotalNet={(anyEstimated ? "≈ " : "") + formatMoney(view.summary.totalAnnualizedNet, lang)}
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
      {anyEstimated ? <p className="text-label-sm text-on-surface-variant">{t.declaredNote}</p> : null}
    </section>
  );
}

function Reminder({ text }: { text: string }) {
  return (
    <p className="flex items-start gap-2 text-label-md text-on-surface border border-status-warning/50 bg-status-warning/10 rounded-sm px-3 py-2" data-testid="update-reminder">
      <span className="material-symbols-outlined text-status-warning" style={{ fontSize: "18px" }} aria-hidden="true">
        update
      </span>
      {text}
    </p>
  );
}

function CareerCard({ view, t, lang, upload, dueYear }: { view: IncomeView; t: T; lang: string; upload: Dictionary["upload"]; dueYear?: number }) {
  const first = view.declared[0];
  const last = view.declared.at(-1);
  return (
    <section className={CARD} aria-labelledby="career-title">
      <div>
        <h2 id="career-title" className="text-headline-sm text-on-surface">{t.careerTitle}</h2>
        <p className="text-label-md text-on-surface-variant mt-1">{t.careerHint}</p>
      </div>
      {dueYear ? <Reminder text={t.careerDue.replace("{year}", String(dueYear))} /> : null}
      {first && last ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="text-label-md text-on-surface">
            {t.careerImported.replace("{count}", String(view.declared.length)).replace("{from}", String(first.year)).replace("{to}", String(last.year))}
            {view.declaredImportedAt ? (
              <span className="text-on-surface-variant"> · {t.careerImportedAt.replace("{date}", formatDate(view.declaredImportedAt.slice(0, 10), lang))}</span>
            ) : null}
          </p>
          <form action={clearCareerStatementAction.bind(null, lang)}>
            <button type="submit" className="text-label-md text-primary underline underline-offset-4">{t.careerRemove}</button>
          </form>
        </div>
      ) : null}
      <form action={importCareerStatementAction.bind(null, lang)} className="flex flex-col gap-stack-sm">
        <FileDropZone
          id="career-file"
          name="file"
          accept="application/pdf"
          extensions={[".pdf"]}
          badge="↑ .pdf"
          required
          labels={{ title: upload.dropHint, hint: upload.dropOr, dropHere: upload.dropHere, selected: upload.fileSelected, wrongType: upload.wrongType }}
        />
        <div>
          <button type="submit" className={BUTTON_SECONDARY}>{first ? t.careerReplace : t.careerImport}</button>
        </div>
      </form>
    </section>
  );
}

function TaxCard({ view, t, lang, upload, dueYear }: { view: IncomeView; t: T; lang: string; upload: Dictionary["upload"]; dueYear?: number }) {
  const first = view.taxYears[0];
  const last = view.taxYears.at(-1);
  return (
    <section className={CARD} aria-labelledby="tax-title">
      <div>
        <h2 id="tax-title" className="text-headline-sm text-on-surface">{t.taxTitle}</h2>
        <p className="text-label-md text-on-surface-variant mt-1">{t.taxHint}</p>
      </div>
      {dueYear ? <Reminder text={t.taxDue.replace("{year}", String(dueYear))} /> : null}
      {first && last ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="text-label-md text-on-surface">
            {t.taxImported.replace("{count}", String(view.taxYears.length)).replace("{from}", String(first.year)).replace("{to}", String(last.year))}
            {view.taxImportedAt ? (
              <span className="text-on-surface-variant"> · {t.careerImportedAt.replace("{date}", formatDate(view.taxImportedAt.slice(0, 10), lang))}</span>
            ) : null}
          </p>
          <form action={clearTaxYearsAction.bind(null, lang)}>
            <button type="submit" className="text-label-md text-primary underline underline-offset-4">{t.careerRemove}</button>
          </form>
        </div>
      ) : null}
      <form action={importTaxYearsAction.bind(null, lang)} className="flex flex-col gap-stack-sm">
        <FileDropZone
          id="tax-file"
          name="file"
          accept="application/json,.json"
          extensions={[".json"]}
          badge="↑ .json"
          required
          labels={{ title: t.taxDrop, hint: upload.dropOr, dropHere: upload.dropHere, selected: upload.fileSelected, wrongType: upload.wrongType }}
        />
        <div>
          <button type="submit" className={BUTTON_SECONDARY}>{t.taxImport}</button>
        </div>
      </form>
    </section>
  );
}

function ExtrasCard({ view, t, lang, accountName }: { view: IncomeView; t: T; lang: string; accountName: Map<string, string> }) {
  const monthName = (m: number) => new Intl.DateTimeFormat(localeFor(lang), { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2000, m - 1, 15)));
  const extras = [...(view.extraPay?.months ?? [])].sort((a, b) => Number(b.recurring) - Number(a.recurring) || b.latest.compare(a.latest));
  const s = view.taxSettlement;
  const taxItem = view.taxItem;
  const taxUpToDate = s && taxItem && taxItem.kind === (s.amount.isPositive() ? "income" : "expense") && taxItem.item.amount.equals(s.amount.abs());
  return (
    <section className={CARD} aria-labelledby="extras-title">
      <div>
        <h2 id="extras-title" className="text-headline-sm text-on-surface">{t.extrasTitle}</h2>
        <p className="text-label-md text-on-surface-variant mt-1">{t.extrasHint}</p>
      </div>
      <ul className="flex flex-col gap-3">
        {extras.map((e) => {
          const amount = formatMoney(e.latest, lang);
          const bonusItem = view.bonusItems.find((i) => i.startDate.month === e.month);
          const upToDate = bonusItem && bonusItem.amount.equals(e.latest);
          return (
            <li key={e.month} className="flex flex-col gap-1.5 border-t border-outline-variant pt-3 first:border-t-0 first:pt-0">
              <p className="text-body-md text-on-surface">
                {t.extraRow.replace("{month}", monthName(e.month)).replace("{amount}", amount)}
              </p>
              <p className="text-label-sm text-on-surface-variant">
                {(e.recurring ? t.extraRecurring : t.extraOnce).replace("{periods}", e.occurrences.map((o) => monthLabel(o.period, lang)).join(", "))}
                {" · "}
                {t.extraTypical.replace("{amount}", formatMoney(view.extraPay!.typicalMonth, lang))}
              </p>
              {upToDate ? (
                <p className="flex items-center gap-1 text-label-md text-status-healthy">
                  <span className="material-symbols-outlined" aria-hidden style={{ fontSize: "16px" }}>check_circle</span>
                  {t.extraInPlan.replace("{account}", accountName.get(bonusItem!.accountId) ?? bonusItem!.accountId)}
                </p>
              ) : (
                <form action={applyExtraPayAction.bind(null, lang)}>
                  <input type="hidden" name="month" value={e.month} />
                  {bonusItem ? <input type="hidden" name="incomeId" value={bonusItem.id} /> : null}
                  <button type="submit" className={BUTTON_SECONDARY}>
                    {(bonusItem ? t.extraUpdate : t.extraAdd).replace("{amount}", amount).replace("{month}", monthName(e.month))}
                  </button>
                </form>
              )}
            </li>
          );
        })}
        {s ? (
          <li className="flex flex-col gap-1.5 border-t border-outline-variant pt-3 first:border-t-0 first:pt-0">
            <p className="text-body-md text-on-surface">
              {(s.amount.isPositive() ? t.taxRefundRow : t.taxPaymentRow)
                .replace("{amount}", formatMoney(s.amount.abs(), lang))
                .replace("{month}", monthName(s.month))
                .replace("{year}", String(s.basedOn))}
            </p>
            <p className="text-label-sm text-on-surface-variant">{t.taxSettlementNote}</p>
            {taxUpToDate && taxItem ? (
              <p className="flex items-center gap-1 text-label-md text-status-healthy">
                <span className="material-symbols-outlined" aria-hidden style={{ fontSize: "16px" }}>check_circle</span>
                {t.extraInPlan.replace("{account}", accountName.get(taxItem.item.accountId) ?? taxItem.item.accountId)}
              </p>
            ) : (
              <form action={applyTaxSettlementAction.bind(null, lang)}>
                <button type="submit" className={BUTTON_SECONDARY}>
                  {(taxItem ? t.extraUpdate : t.taxAdd).replace("{amount}", formatMoney(s.amount.abs(), lang)).replace("{month}", monthName(s.month))}
                </button>
              </form>
            )}
          </li>
        ) : null}
      </ul>
    </section>
  );
}
