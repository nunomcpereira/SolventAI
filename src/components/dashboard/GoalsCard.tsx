"use client";

import { useActionState } from "react";
import { useKeepValuesSubmit } from "../ui/useKeepValuesSubmit.js";

export interface GoalRow {
  id: string;
  name: string;
  kind: "liquidity" | "net_worth" | "debt";
  target: string;
  current: string;
  remaining: string;
  /** 0–1. */
  progress: number;
  reached: boolean;
  /** Already worded: "≈ 03/2027 at 2 976 €/month", or why there's no date. */
  pace: string;
  /** Already worded, when there's a target date. */
  deadline?: string;
  onTrack?: boolean;
}

export interface GoalsCardLabels {
  title: string;
  help: string;
  empty: string;
  name: string;
  kind: string;
  kinds: Record<string, string>;
  target: string;
  targetDate: string;
  add: string;
  delete: string;
  reached: string;
  remaining: string;
  onTrack: string;
  offTrack: string;
  errors: Record<string, string>;
}

type Result = { kind: "error"; code: string } | { kind: "created" } | { kind: "deleted" } | null;

const input = "border border-outline-variant rounded-lg px-2 py-1.5 text-body-sm bg-surface-container-lowest focus:outline-none focus:border-primary w-full min-w-0";

/** Money goals with their progress and expected date at the current pace; add or remove in place. */
export function GoalsCard({
  goals,
  labels,
  action,
}: {
  goals: GoalRow[];
  labels: GoalsCardLabels;
  action: (prev: Result, formData: FormData) => Promise<Result>;
}) {
  const [result, run, pending] = useActionState(action, null);
  const onSubmit = useKeepValuesSubmit(run);
  return (
    <section className="min-w-0" data-testid="goals-card" aria-labelledby="goals-title">
      <div className="border-b border-on-surface pb-2 mb-4">
        <h3 id="goals-title" className="text-headline-sm text-on-surface">
          {labels.title}
        </h3>
        <p className="text-body-sm text-on-surface-variant mt-1">{labels.help}</p>
      </div>
      {goals.length === 0 ? <p className="text-body-md text-on-surface-variant mb-4">{labels.empty}</p> : null}
      <ul className="flex flex-col gap-4 mb-5">
        {goals.map((g) => (
          <li key={g.id} className="flex flex-col gap-1.5" data-testid="goal">
            <div className="flex items-baseline justify-between gap-3 flex-wrap">
              <span className="text-body-md text-on-surface font-medium">
                {g.name} <span className="eyebrow">· {labels.kinds[g.kind]}</span>
              </span>
              <span className="text-body-sm text-on-surface tabular-nums">
                {g.current} / {g.target}
              </span>
            </div>
            <div
              className="h-2 w-full rounded-full bg-surface-container-high overflow-hidden"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(g.progress * 100)}
              aria-label={g.name}
            >
              <div className={`h-full ${g.reached ? "bg-status-healthy" : "bg-primary"}`} style={{ width: `${Math.round(g.progress * 100)}%` }} />
            </div>
            <div className="flex items-start justify-between gap-3 flex-wrap text-label-sm text-on-surface-variant">
              <span>
                {g.reached ? (
                  <span className="text-status-healthy font-medium">{labels.reached}</span>
                ) : (
                  <>
                    {labels.remaining.replace("{amount}", g.remaining)} · {g.pace}
                  </>
                )}
                {!g.reached && g.deadline ? (
                  <span className={`block ${g.onTrack ? "text-status-healthy" : "text-status-danger"}`}>
                    {g.onTrack ? labels.onTrack : labels.offTrack} — {g.deadline}
                  </span>
                ) : null}
              </span>
              <form onSubmit={onSubmit}>
                <input type="hidden" name="goalId" value={g.id} />
                <button type="submit" name="_op" value="delete" disabled={pending} className="text-status-danger disabled:opacity-50">
                  {labels.delete}
                </button>
              </form>
            </div>
          </li>
        ))}
      </ul>
      <form key={result?.kind === "created" ? `n${goals.length}` : "n"} onSubmit={onSubmit} className="grid grid-cols-2 md:grid-cols-5 gap-2 items-end" data-testid="goal-new">
        <label className="flex flex-col gap-1 eyebrow md:col-span-2">
          {labels.name}
          <input name="name" required className={input} />
        </label>
        <label className="flex flex-col gap-1 eyebrow">
          {labels.kind}
          <select name="kind" defaultValue="liquidity" className={input}>
            {Object.entries(labels.kinds).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 eyebrow">
          {labels.target}
          <input name="target" required inputMode="decimal" className={input} />
        </label>
        <label className="flex flex-col gap-1 eyebrow">
          {labels.targetDate}
          <input type="date" name="targetDate" className={input} />
        </label>
        <div className="col-span-2 md:col-span-5 flex items-center gap-3 flex-wrap">
          <button type="submit" name="_op" value="create" disabled={pending} className="bg-primary text-on-primary rounded-lg px-4 py-2 text-label-md font-medium hover:opacity-90 disabled:opacity-50">
            {labels.add}
          </button>
          {result?.kind === "error" ? (
            <span className="text-label-md text-status-danger" role="status">
              {labels.errors[result.code] ?? result.code}
            </span>
          ) : null}
        </div>
      </form>
    </section>
  );
}
