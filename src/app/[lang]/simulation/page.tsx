import { notFound } from "next/navigation";
import { SUPPORTED_LANGUAGES, type Language } from "../../../lib/i18n/locales.js";
import { getDictionary } from "../../../lib/i18n/getDictionary.js";
import { listScenarios, runScenarioAgainstBase, MAX_TIMELINE_MONTH_OFFSET } from "../../../lib/services/scenarioService.js";
import { IsoDate } from "../../../engine/dates/isoDate.js";
import { listAccounts } from "../../../lib/services/accountsService.js";
import { listRecurringIncomes, listRecurringExpenses } from "../../../lib/services/recurringItemsService.js";
import { listLoanSummaries } from "../../../lib/services/loansPageService.js";
import { getIncomeCategoryOptions } from "../../../lib/settings/typeOptions.js";
import { getSettings } from "../../../lib/services/settingsService.js";
import { formatMoney, formatDate, formatMonthYear } from "../../../lib/format.js";
import { SimulationChartCard, type ChartNavigation } from "../../../components/simulation/SimulationChartCard.js";
import { EventEntryForm, type EventEntryFormInitial } from "../../../components/simulation/EventEntryForm.js";
import { EmergencyFundPicker } from "../../../components/simulation/EmergencyFundPicker.js";
import { NetWorthChart } from "../../../components/simulation/NetWorthChart.js";
import { EditEventModal } from "../../../components/simulation/EditEventModal.js";
import { type ChartEventMarker } from "../../../components/charts/ComparisonChart.js";
import { Money } from "../../../engine/money/money.js";
import { Decimal } from "../../../engine/money/decimal.js";
import { type SimulationEvent } from "../../../domain/scenarios/scenario.js";
import { createScenarioAction, deleteScenarioAction, addEventAction, updateEventAction, deleteEventAction, setEmergencyFundAction } from "./actions.js";
import { LiveRefresh } from "../../../components/ui/LiveRefresh.js";

function isSupportedLanguage(value: string): value is Language {
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(value);
}

interface EventDescriptionContext {
  accounts: { id: string; name: string; currency: string }[];
  incomes: { id: string; category: string; currency: string }[];
  expenses: { id: string; category: string; currency: string }[];
  loans: { id: string; name: string; currency: string }[];
  lang: Language;
  labels: {
    oneTimeExpense: string;
    oneTimeIncome: string;
    incomeChange: string;
    expenseChange: string;
    prepayment: string;
    rateChange: string;
    until: string;
    yearlyUntil: string;
    alsoStopped: string;
    transfer: string;
  };
}

function untilSuffix(endDate: IsoDate | undefined, ctx: EventDescriptionContext): string {
  return endDate ? ` (${ctx.labels.until.replace("{date}", formatDate(endDate.toString(), ctx.lang))})` : "";
}

function describeEvent(event: SimulationEvent, ctx: EventDescriptionContext): string {
  const { payload } = event;
  switch (payload.type) {
    case "one_time_expense": {
      const account = ctx.accounts.find((a) => a.id === payload.accountId);
      return `${ctx.labels.oneTimeExpense}: ${formatMoney(payload.amount, ctx.lang)} — ${account?.name ?? payload.accountId}`;
    }
    case "one_time_income": {
      const account = ctx.accounts.find((a) => a.id === payload.accountId);
      return `${ctx.labels.oneTimeIncome}: ${formatMoney(payload.amount, ctx.lang)} — ${account?.name ?? payload.accountId}`;
    }
    case "income_change": {
      const income = ctx.incomes.find((i) => i.id === payload.incomeId);
      const stopped = (payload.alsoStopIncomeIds ?? []).map((id) => ctx.incomes.find((i) => i.id === id)?.category ?? id);
      const stoppedSuffix = stopped.length > 0 ? ` · ${ctx.labels.alsoStopped.replace("{items}", stopped.join(", "))}` : "";
      return `${ctx.labels.incomeChange}: ${formatMoney(payload.newAmount, ctx.lang)} — ${income?.category ?? payload.incomeId}${untilSuffix(payload.endDate, ctx)}${stoppedSuffix}`;
    }
    case "prepayment": {
      const loan = ctx.loans.find((l) => l.id === payload.loanId);
      const yearly = payload.repeatYearlyUntil
        ? ` (${ctx.labels.yearlyUntil.replace("{date}", formatDate(payload.repeatYearlyUntil.toString(), ctx.lang))})`
        : "";
      return `${ctx.labels.prepayment}: ${formatMoney(payload.amount, ctx.lang)} — ${loan?.name ?? payload.loanId}${yearly}`;
    }
    case "rate_change": {
      const loan = ctx.loans.find((l) => l.id === payload.loanId);
      const percent = payload.newAnnualValue.mul(Decimal.fromBigInt(100n)).toString();
      return `${ctx.labels.rateChange}: ${payload.index} → ${percent}% — ${loan?.name ?? payload.loanId}`;
    }
    case "expense_change": {
      const expense = ctx.expenses.find((e) => e.id === payload.expenseId);
      return `${ctx.labels.expenseChange}: ${formatMoney(payload.newAmount, ctx.lang)} — ${expense?.category ?? payload.expenseId}${untilSuffix(payload.endDate, ctx)}`;
    }
    case "account_transfer": {
      const name = (id: string) => ctx.accounts.find((a) => a.id === id)?.name ?? id;
      return `${ctx.labels.transfer}: ${formatMoney(payload.amount, ctx.lang)} — ${name(payload.fromAccountId)} → ${name(payload.toAccountId)}`;
    }
    case "balance_override":
      return `${payload.accountId}: ${formatMoney(payload.newBalance, ctx.lang)}`;
    default: {
      const exhaustive: never = payload;
      return JSON.stringify(exhaustive);
    }
  }
}

/** Whether the account/income/expense/loan an event points at still exists — the
 * simulation skips events whose item was removed, so the list must say so. */
function eventTargetExists(event: SimulationEvent, ctx: EventDescriptionContext): boolean {
  const { payload } = event;
  const has = (list: { id: string }[], id: string) => list.some((x) => x.id === id);
  switch (payload.type) {
    case "one_time_expense":
    case "one_time_income":
      return has(ctx.accounts, payload.accountId);
    case "income_change":
      return has(ctx.incomes, payload.incomeId);
    case "expense_change":
      return has(ctx.expenses, payload.expenseId);
    case "prepayment":
      return has(ctx.loans, payload.loanId) && has(ctx.accounts, payload.sourceAccountId);
    case "rate_change":
      return has(ctx.loans, payload.loanId);
    case "account_transfer":
      return has(ctx.accounts, payload.fromAccountId) && has(ctx.accounts, payload.toAccountId);
    case "balance_override":
      return has(ctx.accounts, payload.accountId);
    default:
      return true;
  }
}

function eventFormInitial(event: SimulationEvent): EventEntryFormInitial {
  const { payload } = event;
  const base = { eventId: event.id, date: event.date.toString() };
  switch (payload.type) {
    case "one_time_expense":
    case "one_time_income":
      return { ...base, eventType: payload.type, accountId: payload.accountId, amount: payload.amount.toDecimalString() };
    case "income_change":
      return {
        ...base,
        eventType: "income_change",
        incomeId: payload.incomeId,
        newAmount: payload.newAmount.toDecimalString(),
        ...(payload.endDate ? { endDate: payload.endDate.toString() } : {}),
        ...(payload.alsoStopIncomeIds ? { alsoStopIncomeIds: payload.alsoStopIncomeIds } : {}),
      };
    case "expense_change":
      return {
        ...base,
        eventType: "expense_change",
        expenseId: payload.expenseId,
        newAmount: payload.newAmount.toDecimalString(),
        ...(payload.endDate ? { endDate: payload.endDate.toString() } : {}),
      };
    case "prepayment":
      return {
        ...base,
        eventType: "prepayment",
        loanId: payload.loanId,
        amount: payload.amount.toDecimalString(),
        strategy: payload.strategy,
        ...(payload.repeatYearlyUntil ? { repeatUntil: payload.repeatYearlyUntil.toString() } : {}),
      };
    case "rate_change":
      return {
        ...base,
        eventType: "rate_change",
        loanId: payload.loanId,
        newAnnualValuePercent: payload.newAnnualValue.mul(Decimal.fromBigInt(100n)).toString(),
      };
    default:
      return { ...base, eventType: "one_time_expense" };
  }
}

export default async function SimulationPage({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string }>;
  searchParams: Promise<{ scenarioId?: string; monthOffset?: string; editEventId?: string; new?: string }>;
}) {
  const { lang } = await params;
  if (!isSupportedLanguage(lang)) notFound();
  const dict = getDictionary(lang);
  const query = await searchParams;

  const requestedMonthOffset = Number(query.monthOffset ?? "0");
  const monthOffset = Number.isFinite(requestedMonthOffset)
    ? Math.min(Math.max(Math.trunc(requestedMonthOffset), -MAX_TIMELINE_MONTH_OFFSET), MAX_TIMELINE_MONTH_OFFSET)
    : 0;

  const [scenarios, accounts, incomes, expenses, loanSummaries, settings] = await Promise.all([
    listScenarios(),
    listAccounts(),
    listRecurringIncomes(),
    listRecurringExpenses(),
    listLoanSummaries(),
    getSettings(),
  ]);
  const incomeCategoryLabelMap = new Map(getIncomeCategoryOptions(settings).map((option) => [option.value, option.label]));
  const selected = query.scenarioId ? scenarios.find((s) => s.id === query.scenarioId) : undefined;
  const result = await runScenarioAgainstBase(selected, monthOffset);
  const accountOptions = accounts.map((account) => ({ id: account.id, name: account.name, currency: account.currency }));
  const incomeOptions = incomes.map((income) => ({
    id: income.id,
    accountId: income.accountId,
    category: incomeCategoryLabelMap.get(income.category) ?? income.category,
    amount: income.amount.toDecimalString(),
    currency: income.amount.currency,
  }));
  const expenseItemOptions = expenses.map((expense) => ({ id: expense.id, label: `${expense.category} — ${accounts.find((a) => a.id === expense.accountId)?.name ?? ""}` }));
  const expenseOptions = expenses.map((expense) => ({
    id: expense.id,
    accountId: expense.accountId,
    category: expense.category,
    amount: expense.amount.toDecimalString(),
    currency: expense.amount.currency,
  }));
  const loanOptions = loanSummaries.map((summary) => ({
    id: summary.loan.id,
    name: summary.loan.name,
    sourceAccountId: summary.loan.sourceAccountId,
    currency: summary.loan.principal.currency,
    ...(summary.loan.rate.type !== "fixed" ? { rateIndex: summary.loan.rate.index } : {}),
  }));
  const loanItemOptions = loanSummaries.map((summary) => ({ id: summary.loan.id, label: summary.loan.name }));

  const effectiveMonthOffset = result.monthOffset;
  const scenarioQueryParam = selected ? `scenarioId=${selected.id}&` : "";
  const monthOffsetHref = (offset: number) =>
    `?${scenarioQueryParam}monthOffset=${Math.min(Math.max(offset, result.minMonthOffset), MAX_TIMELINE_MONTH_OFFSET)}`;
  const navigation: ChartNavigation = {
    label: `${formatMonthYear(result.windowStartDate, lang)} – ${formatMonthYear(result.windowEndDate, lang)}`,
    previousYearHref: monthOffsetHref(effectiveMonthOffset - 12),
    nextYearHref: monthOffsetHref(effectiveMonthOffset + 12),
    previousMonthHref: monthOffsetHref(effectiveMonthOffset - 1),
    nextMonthHref: monthOffsetHref(effectiveMonthOffset + 1),
    atStart: effectiveMonthOffset === result.minMonthOffset,
    atEnd: effectiveMonthOffset === MAX_TIMELINE_MONTH_OFFSET,
    previousYearLabel: dict.simulation.previousYear,
    nextYearLabel: dict.simulation.nextYear,
    previousMonthLabel: dict.simulation.previousMonth,
    nextMonthLabel: dict.simulation.nextMonth,
  };

  const scenarioOptions = [
    { id: "", name: dict.simulation.baseScenario, href: `?monthOffset=${effectiveMonthOffset}` },
    ...scenarios.map((scenario) => ({
      id: scenario.id,
      name: `${scenario.name} (${scenario.events.length} ${dict.simulation.events})`,
      href: `?scenarioId=${scenario.id}&monthOffset=${effectiveMonthOffset}`,
    })),
  ];

  const boundCreate = createScenarioAction.bind(null, lang);
  const boundDelete = deleteScenarioAction.bind(null, lang);
  const boundAddEvent = addEventAction.bind(null, lang);
  const boundUpdateEvent = updateEventAction.bind(null, lang);
  const boundDeleteEvent = deleteEventAction.bind(null, lang);

  const activeImpact = selected ? result.scenarioImpact : result.baseImpact;

  const eventTypeLabel = (payload: SimulationEvent["payload"]): string => {
    switch (payload.type) {
      case "one_time_expense":
        return dict.simulation.oneTimeExpense;
      case "one_time_income":
        return dict.simulation.oneTimeIncome;
      case "income_change":
        return dict.simulation.incomeChange;
      case "expense_change":
        return dict.simulation.expenseChange;
      case "prepayment":
        return dict.simulation.prepayment;
      case "rate_change":
        return dict.simulation.rateChange;
      case "account_transfer":
        return dict.simulation.transferEvent;
      default:
        return payload.type;
    }
  };
  const activeProjection = result.scenarioProjection.length > 0 ? result.scenarioProjection : result.baseProjection;
  const windowStart = IsoDate.fromString(result.windowStartDate);
  const eventDescriptionCtx: EventDescriptionContext = {
    accounts: accountOptions,
    incomes: incomeOptions,
    expenses: expenseOptions,
    loans: loanOptions,
    lang,
    labels: {
      oneTimeExpense: dict.simulation.oneTimeExpense,
      oneTimeIncome: dict.simulation.oneTimeIncome,
      incomeChange: dict.simulation.incomeChange,
      expenseChange: dict.simulation.expenseChange,
      prepayment: dict.simulation.prepayment,
      rateChange: dict.simulation.rateChange,
      until: dict.simulation.until,
      yearlyUntil: dict.simulation.yearlyUntil,
      alsoStopped: dict.simulation.alsoStopped,
      transfer: dict.simulation.transferEvent,
    },
  };
  const eventMarkers: ChartEventMarker[] = selected
    ? selected.events
        .map((event) => (event.date.year - windowStart.year) * 12 + (event.date.month - windowStart.month))
        .map((monthIndex, i) => ({ event: selected.events[i]!, monthIndex }))
        .filter(({ monthIndex }) => monthIndex >= 0 && monthIndex <= 11)
        .map(({ event, monthIndex }) => ({
          monthInYear: monthIndex + 1,
          label: eventTypeLabel(event.payload),
          date: formatDate(event.date.toString(), lang),
          description: describeEvent(event, eventDescriptionCtx),
          ...(activeProjection[monthIndex]?.effortRatePercent !== undefined
            ? { effortRatePercent: activeProjection[monthIndex]!.effortRatePercent }
            : {}),
          ...(result.baseProjection[monthIndex]?.totalLiquidity !== undefined
            ? { baseLiquidity: result.baseProjection[monthIndex]!.totalLiquidity }
            : {}),
          ...(activeProjection[monthIndex]?.totalLiquidity !== undefined
            ? { scenarioLiquidity: activeProjection[monthIndex]!.totalLiquidity }
            : {}),
        }))
    : [];

  // Liquidity the prepayments cost by the end of the window shown.
  const lastWith = result.scenarioProjection.at(-1);
  const lastWithout = result.withoutPrepaymentsProjection?.at(-1);
  const liquidityGap =
    lastWith && lastWithout
      ? {
          amount: Money.fromDecimalString(lastWithout.totalLiquidity, result.currency).sub(Money.fromDecimalString(lastWith.totalLiquidity, result.currency)),
          date: lastWith.date,
        }
      : undefined;

  // Warnings over the whole forward run (not just the window shown).
  const money = (n: number) => formatMoney(Money.fromDecimalString(n.toFixed(2), result.currency), lang);
  const alertLines: string[] = [
    ...(result.alerts.belowFund && result.emergencyFund
      ? [
          dict.simulation.alertBelowFund
            .replace("{from}", formatMonthYear(result.alerts.belowFund.from, lang))
            .replace("{to}", formatMonthYear(result.alerts.belowFund.to, lang))
            .replace("{amount}", money(Number(result.emergencyFund.amount)))
            .replace("{lowest}", money(result.alerts.belowFund.lowest))
            .replace("{lowestDate}", formatMonthYear(result.alerts.belowFund.lowestDate, lang)),
        ]
      : []),
    ...result.alerts.negativeAccounts.map((a) =>
      dict.simulation.alertNegativeAccount
        .replace("{account}", accountOptions.find((o) => o.id === a.accountId)?.name ?? a.accountId)
        .replace("{from}", formatMonthYear(a.from, lang))
        .replace("{lowest}", money(a.lowest))
        .replace("{lowestDate}", formatMonthYear(a.lowestDate, lang)),
    ),
  ];

  // Totals over every prepayment that had an effect.
  const appliedEffects = result.prepaymentEffects.flatMap((pe) => (pe.applied && pe.effect ? [pe.effect] : []));
  const prepaymentTotals =
    appliedEffects.length > 0
      ? appliedEffects.reduce(
          (t, e) => ({
            cashOut: t.cashOut.add(e.cashOut),
            interestSaved: t.interestSaved.add(e.interestSaved),
            netGain: t.netGain.add(e.netGain),
            monthsSaved: t.monthsSaved + e.monthsSaved,
          }),
          {
            cashOut: Money.zero(result.currency),
            interestSaved: Money.zero(result.currency),
            netGain: Money.zero(result.currency),
            monthsSaved: 0,
          },
        )
      : undefined;

  const editingEvent = selected && query.editEventId ? selected.events.find((e) => e.id === query.editEventId) : undefined;
  const cancelEditHref = `?scenarioId=${selected?.id ?? ""}`;
  const eventForm = selected ? (
    <>
      <h5 className="text-label-md text-on-surface font-semibold mb-3">
        {editingEvent ? dict.simulation.edit : dict.simulation.addEventTo} &ldquo;{selected.name}&rdquo;
      </h5>
      <EventEntryForm
        action={editingEvent ? boundUpdateEvent : boundAddEvent}
        scenarioId={selected.id}
        accounts={accountOptions}
        incomes={incomeOptions}
        expenses={expenseOptions}
        loans={loanOptions}
        defaultCurrency={result.currency}
        {...(editingEvent ? { initial: eventFormInitial(editingEvent), onCancelHref: cancelEditHref } : {})}
        labels={{
          eventType: dict.simulation.eventType,
          oneTimeExpense: dict.simulation.oneTimeExpense,
          oneTimeIncome: dict.simulation.oneTimeIncome,
          incomeChange: dict.simulation.incomeChange,
          expenseChange: dict.simulation.expenseChange,
          prepayment: dict.simulation.prepayment,
          rateChange: dict.simulation.rateChange,
          account: dict.simulation.account,
          amount: dict.simulation.amount,
          date: dict.simulation.date,
          endDate: dict.simulation.endDate,
          endDateHint: dict.simulation.endDateHint,
          income: dict.simulation.income,
          expense: dict.simulation.expense,
          newAmount: dict.simulation.newAmount,
          newAmountHint: dict.simulation.newAmountHint,
          newExpenseAmountHint: dict.simulation.newExpenseAmountHint,
          loan: dict.simulation.loan,
          strategy: dict.simulation.strategy,
          reducePayment: dict.simulation.reducePayment,
          shortenTerm: dict.simulation.shortenTerm,
          prepaymentAmount: dict.simulation.prepaymentAmount,
          repeatUntil: dict.simulation.repeatUntil,
          repeatUntilHint: dict.simulation.repeatUntilHint,
          alsoStop: dict.simulation.alsoStop,
          alsoStopHint: dict.simulation.alsoStopHint,
          newRatePercent: dict.simulation.newRatePercent,
          newRatePercentHint: dict.simulation.newRatePercentHint,
          addEvent: dict.simulation.addEvent,
          save: dict.simulation.save,
          cancel: dict.simulation.cancel,
        }}
      />
    </>
  ) : null;

  return (
    <div className="flex flex-col gap-stack-lg">
      <LiveRefresh scope="accounts" />
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 page-head border-b border-on-surface pb-5">
        <div>
          <h2 className="text-display-lg-mobile md:text-display-lg text-on-surface">{dict.simulation.title}</h2>
          <p className="text-body-lg text-on-surface-variant mt-2">{dict.simulation.subtitle}</p>
        </div>
        <div className="flex items-center gap-3">
          <span className="eyebrow">{dict.simulation.activeScenario}</span>
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 bg-primary" />
            <span className="text-label-md text-on-surface">{selected ? selected.name : dict.simulation.baseScenario}</span>
          </div>
        </div>
      </div>

      {/* Liquidity projection */}
      <div className="bg-surface-container-lowest border border-outline-variant rounded-sm p-4 md:p-6">
        <div className="flex items-center justify-between flex-wrap gap-3 mb-4 md:mb-6">
          <h3 className="text-headline-sm text-on-surface">{dict.simulation.liquidityProjection}</h3>
          <EmergencyFundPicker
            action={setEmergencyFundAction.bind(null, lang)}
            months={result.emergencyFund?.months ?? 0}
            options={[0, 3, 6, 9, 12, 18, 24]}
            label={dict.simulation.emergencyFund}
            offLabel={dict.simulation.emergencyFundOff}
            monthsLabel={dict.simulation.emergencyFundMonths}
          />
        </div>
        {alertLines.length > 0 ? (
          <ul className="mb-4 flex flex-col gap-1 border border-status-danger/40 bg-status-danger/5 rounded-sm px-3 py-2" data-testid="liquidity-alerts">
            {alertLines.map((line) => (
              <li key={line} className="flex items-start gap-2 text-body-sm text-on-surface">
                <span className="material-symbols-outlined text-status-danger" style={{ fontSize: "18px" }} aria-hidden="true">
                  warning
                </span>
                {line}
              </li>
            ))}
          </ul>
        ) : null}
        <SimulationChartCard
          base={result.baseProjection}
          scenario={result.scenarioProjection}
          baseLabel={dict.simulation.baseScenario}
          scenarioLabel={selected ? selected.name : dict.simulation.baseScenario}
          incomeLabel={dict.simulation.incomeLegend}
          loanPaymentsLabel={dict.simulation.loanPaymentsLegend}
          expensesLabel={dict.simulation.expensesLegend}
          ratePercentLabel={dict.simulation.ratePercentLabel}
          effortRatePercentLabel={dict.simulation.dtiShortLabel}
          liquidityLegend={dict.simulation.liquidityLegend}
          {...(result.emergencyFund
            ? {
                emergencyFund: {
                  amount: Number(result.emergencyFund.amount),
                  label: dict.simulation.emergencyFundLine
                    .replace("{n}", String(result.emergencyFund.months))
                    .replace("{amount}", formatMoney(Money.fromDecimalString(result.emergencyFund.amount, result.currency), lang)),
                },
              }
            : {})}
          {...(selected && result.withoutPrepaymentsProjection
            ? {
                withoutPrepayments: result.withoutPrepaymentsProjection,
                withoutPrepaymentsLabel: dict.simulation.withoutPrepaymentsLegend.replace("{name}", selected.name),
              }
            : {})}
          {...(result.hasAssets ? { assetsLabel: dict.simulation.assetsRow, netWorthLabel: dict.simulation.netWorthRow } : {})}
          events={eventMarkers}
          actual={result.actualLiquidity}
          actualLabel={dict.dashboard.balanceDriftActual}
          eventEffectTitle={dict.simulation.eventEffectTitle}
          closeLabel={dict.common.close}
          emptyLabel={dict.simulation.empty}
          effortRateTitle={dict.simulation.effortRateDti}
          toneLabels={{ healthy: dict.common.healthy, warning: dict.common.warning, critical: dict.common.critical }}
          accounts={accountOptions}
          incomeItems={incomeOptions.map((income) => ({ id: income.id, label: income.category }))}
          expenseItems={expenseItemOptions}
          loanItems={loanItemOptions}
          currency={result.currency}
          lang={lang}
          accountBalancesTitle={dict.simulation.accountBalancesTitle}
          summaryTitle={dict.simulation.summaryTitle}
          maximizeLabel={dict.simulation.maximize}
          minimizeLabel={dict.simulation.minimize}
          navigation={navigation}
          currentDebtLabel={dict.simulation.currentDebtLabel}
          monthlyPaymentLabel={dict.simulation.monthlyPaymentLabel}
          euriborLabel={dict.simulation.euriborLabel}
          incomeComponentsLabel={dict.simulation.incomeComponentsLabel}
          negativeBalanceWarning={dict.simulation.negativeBalanceWarning}
          scenarioOptions={scenarioOptions}
          selectedScenarioId={selected?.id ?? ""}
          scenarioSelectorLabel={dict.simulation.activeScenario}
          solvencyRiskTitle={dict.simulation.solvencyRiskTitle}
          expenseComponentsLabel={dict.simulation.expenseComponentsLabel}
          loanComponentsLabel={dict.simulation.loanComponentsLabel}
          outstandingLabel={dict.simulation.outstandingLabel}
        />
      </div>

      {selected && result.prepaymentEffects.length > 0 ? (
        <div className="bg-surface-container-lowest border border-outline-variant rounded-sm p-4 md:p-6" data-testid="prepayment-effects">
          <h3 className="text-headline-sm text-on-surface">{dict.simulation.prepaymentEffectsTitle}</h3>
          {liquidityGap ? (
            <p className="text-body-md text-on-surface-variant mt-1">
              {dict.simulation.peLiquidityGap
                .replace("{amount}", formatMoney(liquidityGap.amount, lang))
                .replace("{date}", formatMonthYear(liquidityGap.date, lang))}
            </p>
          ) : null}
          <div className="overflow-x-auto mt-4">
            <table className="w-full text-left text-body-sm tabular-nums">
              <thead>
                <tr className="text-label-sm text-on-surface-variant border-b border-outline-variant">
                  <th className="py-2 pr-4 font-normal">{dict.simulation.date}</th>
                  <th className="py-2 pr-4 font-normal">{dict.simulation.loan}</th>
                  <th className="py-2 pr-4 font-normal text-right">{dict.simulation.peCashOut}</th>
                  <th className="py-2 pr-4 font-normal text-right">{dict.simulation.pePayment}</th>
                  <th className="py-2 pr-4 font-normal text-right">{dict.simulation.peInstalmentsFewer}</th>
                  <th className="py-2 pr-4 font-normal text-right">{dict.simulation.peInterestSaved}</th>
                  <th className="py-2 pr-4 font-normal text-right">{dict.simulation.peNetGain}</th>
                  <th className="py-2 font-normal text-right">{dict.simulation.peBreakEven}</th>
                </tr>
              </thead>
              <tbody>
                {result.prepaymentEffects.map((pe) => {
                  const loanName = loanOptions.find((l) => l.id === pe.loanId)?.name ?? pe.loanId;
                  const e = pe.effect;
                  return (
                    <tr key={pe.eventId} className="border-b border-outline-variant">
                      <td className="py-2 pr-4 text-on-surface whitespace-nowrap">{formatDate(pe.date, lang)}</td>
                      <td className="py-2 pr-4 text-on-surface">
                        {loanName}
                        <span className="block eyebrow">{pe.strategy === "shorten_term" ? dict.simulation.shortenTerm : dict.simulation.reducePayment}</span>
                      </td>
                      {!pe.applied || !e ? (
                        <td colSpan={6} className="py-2 text-label-sm text-on-surface-variant">
                          {!pe.applied ? dict.simulation.peNotApplied : dict.simulation.peNoData}
                        </td>
                      ) : (
                        <>
                          <td className="py-2 pr-4 text-right text-on-surface">{formatMoney(e.cashOut, lang)}</td>
                          <td className="py-2 pr-4 text-right text-on-surface whitespace-nowrap">
                            {formatMoney(e.paymentBefore, lang)} → {formatMoney(e.paymentAfter, lang)}
                          </td>
                          <td className="py-2 pr-4 text-right text-on-surface">{e.monthsSaved > 0 ? e.monthsSaved : "—"}</td>
                          <td className="py-2 pr-4 text-right text-on-surface">{formatMoney(e.interestSaved, lang)}</td>
                          <td className={`py-2 pr-4 text-right font-semibold ${e.netGain.isNegative() ? "text-status-danger" : "text-status-healthy"}`}>
                            {formatMoney(e.netGain, lang)}
                          </td>
                          <td className="py-2 text-right text-on-surface whitespace-nowrap">
                            {e.breakEvenMonths !== undefined
                              ? dict.simulation.peBreakEvenValue
                                  .replace("{years}", (e.breakEvenMonths / 12).toLocaleString(lang, { maximumFractionDigits: 1 }))
                                  .replace("{months}", String(e.breakEvenMonths))
                              : "—"}
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
              {prepaymentTotals && result.prepaymentEffects.length > 1 ? (
                <tfoot>
                  <tr className="font-semibold text-on-surface">
                    <td className="py-2 pr-4" colSpan={2}>{dict.simulation.peTotal}</td>
                    <td className="py-2 pr-4 text-right">{formatMoney(prepaymentTotals.cashOut, lang)}</td>
                    <td className="py-2 pr-4" />
                    <td className="py-2 pr-4 text-right">{prepaymentTotals.monthsSaved > 0 ? prepaymentTotals.monthsSaved : "—"}</td>
                    <td className="py-2 pr-4 text-right">{formatMoney(prepaymentTotals.interestSaved, lang)}</td>
                    <td className={`py-2 pr-4 text-right ${prepaymentTotals.netGain.isNegative() ? "text-status-danger" : "text-status-healthy"}`}>
                      {formatMoney(prepaymentTotals.netGain, lang)}
                    </td>
                    <td className="py-2" />
                  </tr>
                </tfoot>
              ) : null}
            </table>
          </div>
        </div>
      ) : null}

      {result.hasAssets ? (
        <div className="bg-surface-container-lowest border border-outline-variant rounded-sm p-4 md:p-6" data-testid="net-worth-card">
          <h3 className="text-headline-sm text-on-surface">{dict.simulation.netWorthTitle}</h3>
          <p className="text-body-md text-on-surface-variant mt-1 mb-4">{dict.simulation.netWorthHelp}</p>
          <NetWorthChart
            base={result.baseProjection}
            {...(selected ? { scenario: result.scenarioProjection } : {})}
            labels={{
              base: dict.simulation.baseScenario,
              scenario: selected?.name ?? dict.simulation.baseScenario,
              chartLabel: dict.simulation.netWorthTitle,
            }}
            currency={result.currency}
            lang={lang}
          />
        </div>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter">
        {/* Left: Liquidity Impact */}
        <div className="lg:col-span-5 flex flex-col gap-gutter">
          <div className="bg-surface-container-lowest border border-outline-variant rounded-sm p-5">
            <div className="flex items-center gap-2 mb-4">
              <h4 className="text-label-md text-on-surface font-semibold">{dict.simulation.liquidityImpact}</h4>
            </div>
            <div className="flex flex-col gap-4">
              <div className="flex justify-between items-end border-b border-outline-variant pb-2">
                <span className="eyebrow">{dict.simulation.availableLiquidityNow}</span>
                <span className="text-headline-sm text-on-surface">
                  {formatMoney(Money.fromDecimalString(activeImpact.availableLiquidityNow, result.currency), lang)}
                </span>
              </div>
              <div className="flex justify-between items-end">
                <span className="eyebrow">{dict.simulation.projectedMinimumLiquidity}</span>
                <span className="text-headline-sm text-on-surface">
                  {formatMoney(Money.fromDecimalString(activeImpact.projectedMinimumLiquidity, result.currency), lang)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Right: Scenario management + event form */}
        <div className="lg:col-span-7 flex flex-col gap-gutter">
          <div className="bg-surface-container-lowest border border-outline-variant rounded-sm p-4 md:p-6">
            <h4 className="text-headline-sm text-on-surface mb-4">{dict.simulation.scenarios}</h4>
            {scenarios.length === 0 ? (
              <p className="text-body-md text-on-surface-variant mb-stack-md">{dict.simulation.noScenariosYet}</p>
            ) : (
              <ul className="flex flex-col gap-stack-sm mb-stack-md">
                {scenarios.map((scenario) => (
                  <li
                    key={scenario.id}
                    className={`flex items-center justify-between rounded-lg px-3 py-2 border ${scenario.id === selected?.id ? "border-primary bg-surface-container-low" : "border-outline-variant"}`}
                  >
                    <a
                      href={`?scenarioId=${scenario.id}`}
                      className={`text-body-md ${scenario.id === selected?.id ? "text-primary font-semibold" : "text-on-surface"}`}
                    >
                      {scenario.name} ({scenario.events.length} {dict.simulation.events})
                    </a>
                    <form action={boundDelete}>
                      <input type="hidden" name="scenarioId" value={scenario.id} />
                      <button type="submit" className="text-label-sm text-status-danger">
                        {dict.simulation.delete}
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
            <form action={boundCreate} className="flex gap-stack-sm">
              <input
                name="name"
                placeholder={dict.simulation.newScenarioNamePlaceholder}
                required
                // Sidebar "New Analysis" lands here with ?new=1 — jump straight to naming one.
                autoFocus={query.new === "1"}
                className="border border-outline-variant rounded-lg px-3 py-2 text-body-md flex-1 focus:outline-none focus:border-primary"
              />
              <button type="submit" className="bg-primary text-on-primary rounded-lg px-4 py-2 text-label-md font-medium hover:opacity-90 transition-opacity">
                {dict.simulation.create}
              </button>
            </form>
          </div>

          {selected ? (
            <div className="bg-surface-container-lowest border border-outline-variant rounded-sm p-4 md:p-6 flex flex-col">
              <div className="flex items-center gap-2 mb-6 border-b border-outline-variant pb-4">
                <h4 className="text-headline-sm text-on-surface">{dict.simulation.scenarioEvents}</h4>
              </div>

              {selected.events.length === 0 ? (
                <p className="text-body-md text-on-surface-variant mb-stack-md">{dict.simulation.noEventsYet}</p>
              ) : (
                <ul className="flex flex-col gap-stack-sm mb-stack-md">
                  {selected.events.map((event) => (
                    <li
                      key={event.id}
                      className={`flex items-center justify-between rounded-lg px-3 py-2 border gap-3 ${event.id === editingEvent?.id ? "border-primary bg-surface-container-low" : "border-outline-variant"}`}
                    >
                      <div className="flex flex-col">
                        <span className="text-body-md text-on-surface">{describeEvent(event, eventDescriptionCtx)}</span>
                        <span className="eyebrow">{formatDate(event.date.toString(), lang)}</span>
                        {eventTargetExists(event, eventDescriptionCtx) ? null : (
                          <span className="text-label-sm text-status-danger" data-testid="orphan-event">
                            {dict.simulation.orphanEvent}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        {/* The event form edits every type except transfers and balance overrides. */}
                        {event.payload.type !== "account_transfer" && event.payload.type !== "balance_override" ? (
                          <a href={`?scenarioId=${selected.id}&editEventId=${event.id}`} className="text-label-sm text-primary">
                            {dict.simulation.edit}
                          </a>
                        ) : null}
                        <form action={boundDeleteEvent}>
                          <input type="hidden" name="scenarioId" value={selected.id} />
                          <input type="hidden" name="eventId" value={event.id} />
                          <button type="submit" className="text-label-sm text-status-danger">
                            {dict.simulation.delete}
                          </button>
                        </form>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {editingEvent ? (
                <EditEventModal cancelHref={cancelEditHref}>{eventForm}</EditEventModal>
              ) : (
                <div className="border-t border-outline-variant pt-4">{eventForm}</div>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
