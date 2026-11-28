/**
 * When a newer year of official data should already be out, so the app can say it's time
 * to import it again: the IRS assessment for a year is usually out by July of the next
 * year (returns are filed April–June), and Social Security has a full year declared by
 * March of the next. Only for data that was imported before.
 */
export interface UpdateReminders {
  /** Income year whose IRS assessment should be available but isn't imported. */
  tax?: number;
  /** Year the Social Security statement should already cover but doesn't. */
  socialSecurity?: number;
}

export function updateReminders(today: string, latestTaxYear?: number, latestDeclaredYear?: number): UpdateReminders {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const taxDue = month >= 7 ? year - 1 : year - 2;
  const ssDue = month >= 3 ? year - 1 : year - 2;
  return {
    ...(latestTaxYear !== undefined && latestTaxYear < taxDue ? { tax: taxDue } : {}),
    ...(latestDeclaredYear !== undefined && latestDeclaredYear < ssDue ? { socialSecurity: ssDue } : {}),
  };
}
