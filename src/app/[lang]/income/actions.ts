"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  applySalaryEstimate,
  applyExtraPay,
  applyTaxSettlement,
  CareerStatementError,
  clearCareerStatement,
  clearTaxYears,
  importCareerStatement,
  importTaxYears,
  TaxYearsError,
  clearPayslipFolder,
  excludePayslip,
  setPayslipPassword,
  includePayslip,
  PayslipFolderError,
  scanPayslips,
  setPayslipFolder,
  setPayslipStorage,
} from "../../../lib/services/payslipService.js";
import { emitChange } from "../../../lib/services/changeEvents.js";

function revalidateIncome(lang: string): void {
  revalidatePath(`/${lang}/income`);
}

/** Settings: sets the payslip folder and reads it. */
export async function setPayslipFolderAction(lang: string, formData: FormData): Promise<void> {
  const folder = String(formData.get("folder") ?? "");
  let target = `/${lang}/settings?payslips=saved#payslips`;
  try {
    await setPayslipFolder(folder);
  } catch (error) {
    if (!(error instanceof PayslipFolderError)) throw error;
    target = `/${lang}/settings?payslipsError=${error.code}#payslips`;
  }
  revalidateIncome(lang);
  revalidatePath(`/${lang}/settings`);
  redirect(target);
}

/** Settings: switches payslip reading off. */
export async function clearPayslipFolderAction(lang: string): Promise<void> {
  await clearPayslipFolder();
  revalidateIncome(lang);
  revalidatePath(`/${lang}/settings`);
  redirect(`/${lang}/settings?payslips=off#payslips`);
}

/** Settings: keep payslip PDFs only in the folder, or also a copy in the database. */
export async function setPayslipStorageAction(lang: string, formData: FormData): Promise<void> {
  const storage = formData.get("storage") === "database" ? "database" : "reference";
  await setPayslipStorage(storage);
  revalidateIncome(lang);
  revalidatePath(`/${lang}/settings`);
  redirect(`/${lang}/settings?payslips=storage#payslips`);
}

export async function rescanPayslipsAction(lang: string): Promise<void> {
  await scanPayslips();
  revalidateIncome(lang);
  redirect(`/${lang}/income?scanned=1`);
}

export async function applySalaryAction(lang: string, formData: FormData): Promise<void> {
  const incomeId = String(formData.get("incomeId") ?? "") || undefined;
  await applySalaryEstimate(incomeId);
  for (const page of ["income", "accounts", "loans", "dashboard", "simulation"]) revalidatePath(`/${lang}/${page}`);
  emitChange("accounts");
  emitChange("loans");
  redirect(`/${lang}/income?salary=1`);
}

/** Leaves one payslip out of the history (the PDF stays in the folder). */
export async function excludePayslipAction(lang: string, formData: FormData): Promise<void> {
  await excludePayslip(String(formData.get("fileId") ?? ""));
  revalidateIncome(lang);
  // Ignoring a file from the folder's problem list stays on the folder card.
  if (formData.get("from") === "folder") redirect(`/${lang}/income?ignored=1#folder-title`);
  redirect(`/${lang}/income?excluded=1#history-title`);
}

/** Saves the password for locked payslip PDFs (empty removes it) and reads the folder again. */
export async function setPayslipPasswordAction(lang: string, formData: FormData): Promise<void> {
  await setPayslipPassword(formData.get("remove") ? "" : String(formData.get("password") ?? ""));
  revalidateIncome(lang);
  redirect(`/${lang}/income?password=1#folder-title`);
}

export async function includePayslipAction(lang: string, formData: FormData): Promise<void> {
  await includePayslip(String(formData.get("fileId") ?? ""));
  revalidateIncome(lang);
  redirect(`/${lang}/income?included=1`);
}

/** Imports the Social Security yearly career statement (PDF). */
export async function importCareerStatementAction(lang: string, formData: FormData): Promise<void> {
  const file = formData.get("file");
  let target = `/${lang}/income?career=saved#career-title`;
  if (!(file instanceof File) || file.size === 0) {
    target = `/${lang}/income?error=no_file#career-title`;
  } else {
    try {
      await importCareerStatement(new Uint8Array(await file.arrayBuffer()));
    } catch (error) {
      if (!(error instanceof CareerStatementError)) throw error;
      target = `/${lang}/income?error=${error.code}#career-title`;
    }
  }
  revalidateIncome(lang);
  redirect(target);
}

export async function clearCareerStatementAction(lang: string): Promise<void> {
  await clearCareerStatement();
  revalidateIncome(lang);
  redirect(`/${lang}/income?career=removed`);
}

/** Imports yearly IRS figures (JSON) extracted from the tax returns. */
export async function importTaxYearsAction(lang: string, formData: FormData): Promise<void> {
  const file = formData.get("file");
  let target = `/${lang}/income?tax=saved#career-title`;
  if (!(file instanceof File) || file.size === 0 || file.size > 200_000) {
    target = `/${lang}/income?error=no_file#career-title`;
  } else {
    try {
      await importTaxYears(await file.text());
    } catch (error) {
      if (!(error instanceof TaxYearsError)) throw error;
      target = `/${lang}/income?error=invalid_tax_file#career-title`;
    }
  }
  revalidateIncome(lang);
  redirect(target);
}

export async function clearTaxYearsAction(lang: string): Promise<void> {
  await clearTaxYears();
  revalidateIncome(lang);
  redirect(`/${lang}/income?tax=removed`);
}

function revalidatePlan(lang: string): void {
  for (const page of ["income", "accounts", "loans", "dashboard", "simulation"]) revalidatePath(`/${lang}/${page}`);
  emitChange("accounts");
  emitChange("loans");
}

/** Puts a yearly extra (the bonus) from the payslips in the plan. */
export async function applyExtraPayAction(lang: string, formData: FormData): Promise<void> {
  const month = Number(formData.get("month"));
  const incomeId = String(formData.get("incomeId") ?? "") || undefined;
  await applyExtraPay(month, incomeId);
  revalidatePlan(lang);
  redirect(`/${lang}/income?extras=bonus#extras-title`);
}

/** Puts the expected yearly IRS settlement in the plan. */
export async function applyTaxSettlementAction(lang: string): Promise<void> {
  await applyTaxSettlement();
  revalidatePlan(lang);
  redirect(`/${lang}/income?extras=tax#extras-title`);
}
