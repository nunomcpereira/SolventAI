import "server-only";
import { getDb } from "./db.js";

const EMERGENCY_FUND_MONTHS = "emergency_fund_months";
export const DEFAULT_EMERGENCY_FUND_MONTHS = 6;
export const MAX_EMERGENCY_FUND_MONTHS = 24;

async function get(key: string): Promise<string | undefined> {
  const row = (await getDb()).prepare("SELECT value FROM preferences WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value;
}

async function set(key: string, value: string): Promise<void> {
  (await getDb()).prepare("INSERT INTO preferences (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

/** Months of outgoings (expenses + loan instalments) the emergency fund should cover; 0 turns it off. */
export async function getEmergencyFundMonths(): Promise<number> {
  const raw = Number(await get(EMERGENCY_FUND_MONTHS));
  return Number.isInteger(raw) && raw >= 0 && raw <= MAX_EMERGENCY_FUND_MONTHS ? raw : DEFAULT_EMERGENCY_FUND_MONTHS;
}

export async function setEmergencyFundMonths(months: number): Promise<void> {
  if (!Number.isInteger(months) || months < 0 || months > MAX_EMERGENCY_FUND_MONTHS) throw new Error("Invalid emergency fund months");
  await set(EMERGENCY_FUND_MONTHS, String(months));
}

// Preference key (a name, not a secret) under which the PDF unlock phrase is kept.
const PDF_UNLOCK_KEY = "payslip_pdf_unlock";

/**
 * Password for payslip PDFs that come locked (often the employee's tax number). Kept only
 * in this tenant's local database, like the payslips themselves, and never shown back.
 */
export async function getPayslipPdfPassword(): Promise<string | undefined> {
  const value = await get(PDF_UNLOCK_KEY);
  return value ? value : undefined;
}

export async function setPayslipPdfPassword(password: string): Promise<void> {
  const trimmed = password.trim();
  if (trimmed.length > 200) throw new Error("Password too long");
  if (trimmed) await set(PDF_UNLOCK_KEY, trimmed);
  else (await getDb()).prepare("DELETE FROM preferences WHERE key = ?").run(PDF_UNLOCK_KEY);
}
