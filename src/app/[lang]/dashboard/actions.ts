"use server";

import { revalidatePath } from "next/cache";
import { createAccount } from "../../../lib/services/accountsService.js";
import { createLoan } from "../../../lib/services/loansPageService.js";
import { createScenario } from "../../../lib/services/scenarioService.js";
import { createGoal, deleteGoal, GoalInputError } from "../../../lib/services/goalsService.js";
import { uploadContract } from "../../../lib/services/contractsService.js";
import { getDictionary } from "../../../lib/i18n/getDictionary.js";
import { type Language } from "../../../domain/settings/settings.js";
import { parseAccountFormCreate } from "../../../lib/forms/accountForm.js";
import { parseLoanFormCreate, buildLoanDraftFromExtraction, type LoanContractDraftState } from "../../../lib/forms/loanForm.js";

export type { LoanContractDraftState };

export async function createDashboardAccountAction(lang: string, formData: FormData): Promise<void> {
  await createAccount(parseAccountFormCreate(formData));

  revalidatePath(`/${lang}/dashboard`);
  revalidatePath(`/${lang}/accounts`);
}

export async function createDashboardLoanAction(lang: string, formData: FormData): Promise<void> {
  await createLoan(parseLoanFormCreate(formData));

  revalidatePath(`/${lang}/dashboard`);
  revalidatePath(`/${lang}/loans`);
}

export async function createDashboardScenarioAction(lang: string, formData: FormData): Promise<void> {
  const name = String(formData.get("name") ?? "").trim();
  if (!name) return;

  await createScenario(name);

  revalidatePath(`/${lang}/dashboard`);
  revalidatePath(`/${lang}/simulation`);
}

export async function extractDashboardLoanFromContractAction(
  lang: string,
  _prevState: LoanContractDraftState,
  formData: FormData,
): Promise<LoanContractDraftState> {
  const dict = getDictionary(lang as Language);
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return { status: "error", message: dict.wizards.extractionMissingFile };
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const result = await uploadContract(file.name, bytes);

  return buildLoanDraftFromExtraction(result, {
    missingFile: dict.wizards.extractionMissingFile,
    extractionFailed: dict.wizards.extractionFailed,
    extractionSuccess: dict.wizards.extractionSuccess,
  });
}

/** What a goals-card action did; returned instead of redirecting so the page stays put. */
export type GoalActionResult = { kind: "error"; code: string } | { kind: "created" } | { kind: "deleted" } | null;

/** Creates (`_op` = create) or deletes (`_op` = delete) a goal. */
export async function goalAction(lang: string, _prev: GoalActionResult, formData: FormData): Promise<GoalActionResult> {
  const op = String(formData.get("_op") ?? "create");
  try {
    if (op === "delete") {
      await deleteGoal(String(formData.get("goalId") ?? ""));
      revalidatePath(`/${lang}/dashboard`);
      return { kind: "deleted" };
    }
    const targetDate = String(formData.get("targetDate") ?? "");
    await createGoal({
      name: String(formData.get("name") ?? ""),
      kind: String(formData.get("kind") ?? ""),
      target: String(formData.get("target") ?? ""),
      ...(targetDate ? { targetDate } : {}),
    });
    revalidatePath(`/${lang}/dashboard`);
    return { kind: "created" };
  } catch (error) {
    if (error instanceof GoalInputError) return { kind: "error", code: error.code };
    throw error;
  }
}
