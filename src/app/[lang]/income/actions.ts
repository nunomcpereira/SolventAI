"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  applySalaryEstimate,
  clearPayslipFolder,
  excludePayslip,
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
  redirect(`/${lang}/income?excluded=1#history-title`);
}

export async function includePayslipAction(lang: string, formData: FormData): Promise<void> {
  await includePayslip(String(formData.get("fileId") ?? ""));
  revalidateIncome(lang);
  redirect(`/${lang}/income?included=1`);
}
