"use client";

/** Months of outgoings the emergency fund covers (0 = off); saves as soon as it changes. */
export function EmergencyFundPicker({
  action,
  months,
  options,
  label,
  offLabel,
  monthsLabel,
}: {
  action: (formData: FormData) => Promise<void>;
  months: number;
  options: number[];
  label: string;
  offLabel: string;
  monthsLabel: string;
}) {
  return (
    <form action={action} className="flex items-center gap-2 eyebrow">
      <label className="flex items-center gap-2">
        {label}
        <select
          name="months"
          defaultValue={String(months)}
          onChange={(e) => e.currentTarget.form?.requestSubmit()}
          className="border border-outline-variant rounded-lg px-2 py-1 text-body-sm bg-surface-container-low focus:outline-none focus:border-primary"
        >
          {options.map((n) => (
            <option key={n} value={n}>
              {n === 0 ? offLabel : monthsLabel.replace("{n}", String(n))}
            </option>
          ))}
        </select>
      </label>
    </form>
  );
}
