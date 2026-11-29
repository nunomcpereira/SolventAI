"use server";

import { revalidatePath } from "next/cache";
import {
  createAsset,
  updateAsset,
  deleteAsset,
  estimateAssetValue,
  recalculateAssets,
  AssetInputError,
  AssetEstimateError,
  type AssetInput,
} from "../../../lib/services/assetsService.js";
import { appTodayIso } from "../../../lib/services/db.js";
import { createAccount, listAccounts, updateAccountBalance, deleteAccount, renameAccount, setDefaultAccount } from "../../../lib/services/accountsService.js";
import { type IncomeCategory } from "../../../domain/income/income.js";
import { createRecurringIncome, updateRecurringIncome, deleteRecurringIncome } from "../../../lib/services/recurringItemsService.js";
import { emitChange } from "../../../lib/services/changeEvents.js";
import { parseRecurringEntryCreate, parseRecurringEntryUpdate } from "../../../lib/forms/recurringEntryForm.js";
import { parseAccountFormCreate } from "../../../lib/forms/accountForm.js";
import {
  createRecurringTransfer,
  updateRecurringTransfer,
  deleteRecurringTransfer,
  type RecurringTransferInput,
} from "../../../lib/services/recurringTransfersService.js";
import { type Frequency } from "../../../engine/dates/frequency.js";

function revalidateAccountDependents(lang: string): void {
  revalidatePath(`/${lang}/accounts`);
  revalidatePath(`/${lang}/dashboard`);
  revalidatePath(`/${lang}/loans`);
  revalidatePath(`/${lang}/simulation`);
  emitChange("accounts");
}

export async function createAccountAction(lang: string, formData: FormData): Promise<void> {
  await createAccount(parseAccountFormCreate(formData));
  revalidateAccountDependents(lang);
}

/** Updating an account's balance re-bases every downstream projection (dashboard,
 * loans, simulation) off the new figure — those pages re-fetch live via `emitChange`
 * the same way a scenario "balance_override" event would, just for the real account. */
export async function updateAccountAction(lang: string, formData: FormData): Promise<void> {
  const id = String(formData.get("accountId") ?? "");
  if (!id) return;
  await updateAccountBalance(id, {
    balance: String(formData.get("balance") ?? "0"),
    minimumReserve: String(formData.get("minimumReserve") ?? "0"),
    active: formData.get("active") === "on",
  });
  revalidateAccountDependents(lang);
}

export async function renameAccountAction(lang: string, formData: FormData): Promise<void> {
  const id = String(formData.get("accountId") ?? "");
  if (!id) return;
  await renameAccount(id, String(formData.get("name") ?? ""));
  revalidateAccountDependents(lang);
}

export async function setDefaultAccountAction(lang: string, formData: FormData): Promise<void> {
  const id = String(formData.get("accountId") ?? "");
  if (!id) return;
  await setDefaultAccount(id);
  revalidateAccountDependents(lang);
  revalidatePath(`/${lang}/upload`);
}

export async function deleteAccountAction(lang: string, formData: FormData): Promise<void> {
  const id = String(formData.get("accountId") ?? "");
  if (!id) return;
  await deleteAccount(id);
  revalidateAccountDependents(lang);
}

export async function createRecurringIncomeAction(lang: string, formData: FormData): Promise<void> {
  const accountId = String(formData.get("accountId") ?? "");
  if (!accountId) return;

  const account = (await listAccounts()).find((item) => item.id === accountId);
  if (!account) return;

  await createRecurringIncome({
    ...parseRecurringEntryCreate(formData, account.currency),
    category: String(formData.get("category") ?? "other") as IncomeCategory,
  });

  revalidateAccountDependents(lang);
}

export async function updateRecurringIncomeAction(lang: string, formData: FormData): Promise<void> {
  const id = String(formData.get("incomeId") ?? "");
  const accountId = String(formData.get("accountId") ?? "");
  if (!id || !accountId) return;

  const account = (await listAccounts()).find((item) => item.id === accountId);
  if (!account) return;

  await updateRecurringIncome(id, {
    ...parseRecurringEntryUpdate(formData, account.currency),
    category: String(formData.get("category") ?? "other") as IncomeCategory,
  });

  revalidateAccountDependents(lang);
}

export async function deleteRecurringIncomeAction(lang: string, formData: FormData): Promise<void> {
  const id = String(formData.get("incomeId") ?? "");
  if (!id) return;
  await deleteRecurringIncome(id);
  revalidateAccountDependents(lang);
}

function transferInputFrom(formData: FormData): RecurringTransferInput | undefined {
  const fromAccountId = String(formData.get("fromAccountId") ?? "");
  const toAccountId = String(formData.get("toAccountId") ?? "");
  if (!fromAccountId || !toAccountId || fromAccountId === toAccountId) return undefined;
  const endDate = String(formData.get("endDate") ?? "");
  const description = String(formData.get("description") ?? "");
  return {
    fromAccountId,
    toAccountId,
    amount: String(formData.get("amount") ?? "0"),
    frequency: String(formData.get("frequency") ?? "monthly") as Frequency,
    startDate: String(formData.get("startDate") ?? new Date().toISOString().slice(0, 10)),
    ...(endDate ? { endDate } : {}),
    ...(description ? { description } : {}),
  };
}

export async function createRecurringTransferAction(lang: string, formData: FormData): Promise<void> {
  const input = transferInputFrom(formData);
  if (!input) return;
  await createRecurringTransfer(input);
  revalidateAccountDependents(lang);
}

export async function updateRecurringTransferAction(lang: string, formData: FormData): Promise<void> {
  const id = String(formData.get("transferId") ?? "");
  const input = transferInputFrom(formData);
  if (!id || !input) return;
  await updateRecurringTransfer(id, input);
  revalidateAccountDependents(lang);
}

export async function deleteRecurringTransferAction(lang: string, formData: FormData): Promise<void> {
  const id = String(formData.get("transferId") ?? "");
  if (!id) return;
  await deleteRecurringTransfer(id);
  revalidateAccountDependents(lang);
}

function assetInputFrom(formData: FormData): AssetInput {
  const acquiredOn = String(formData.get("acquiredOn") ?? "");
  return {
    name: String(formData.get("name") ?? ""),
    kind: String(formData.get("kind") ?? "other"),
    value: String(formData.get("value") ?? ""),
    currency: String(formData.get("assetCurrency") ?? "EUR"),
    valuedAt: String(formData.get("valuedAt") ?? ""),
    ...(acquiredOn ? { acquiredOn } : {}),
    latitude: String(formData.get("latitude") ?? ""),
    longitude: String(formData.get("longitude") ?? ""),
    municipality: String(formData.get("municipality") ?? ""),
    areaM2: String(formData.get("areaM2") ?? ""),
    typology: String(formData.get("typology") ?? ""),
    pricePerM2: String(formData.get("pricePerM2") ?? ""),
    priceSource: String(formData.get("priceSource") ?? ""),
  };
}

/** What an asset action did, shown next to the row (or the card's top) without leaving the page. */
export type AssetActionResult =
  | { kind: "error"; assetId?: string; code: string }
  | { kind: "saved"; assetId?: string }
  | { kind: "deleted" }
  | { kind: "estimate"; assetId: string; code: string }
  | { kind: "recalc"; updated: number; skipped: number }
  | null;

/**
 * Every action of the assets card, picked by the clicked button's `_op` (save, delete,
 * estimate, recalc). It returns its outcome instead of redirecting, so the page keeps its
 * scroll position.
 */
export async function assetAction(lang: string, _prev: AssetActionResult, formData: FormData): Promise<AssetActionResult> {
  const op = String(formData.get("_op") ?? "save");
  const id = String(formData.get("assetId") ?? "");
  try {
    if (op === "recalc") {
      const { updated, skipped } = await recalculateAssets(await appTodayIso());
      revalidateAccountDependents(lang);
      return { kind: "recalc", updated, skipped: skipped.length };
    }
    if (op === "delete") {
      if (id) await deleteAsset(id);
      revalidateAccountDependents(lang);
      return { kind: "deleted" };
    }
    if (op === "estimate" && id) {
      await updateAsset(id, assetInputFrom(formData));
      let code = "ok";
      try {
        await estimateAssetValue(id, await appTodayIso());
      } catch (error) {
        if (!(error instanceof AssetEstimateError)) throw error;
        code = error.code;
      }
      revalidateAccountDependents(lang);
      return { kind: "estimate", assetId: id, code };
    }
    if (id) await updateAsset(id, assetInputFrom(formData));
    else await createAsset(assetInputFrom(formData));
    revalidateAccountDependents(lang);
    return { kind: "saved", ...(id ? { assetId: id } : {}) };
  } catch (error) {
    if (error instanceof AssetInputError) return { kind: "error", ...(id ? { assetId: id } : {}), code: error.code };
    throw error;
  }
}
