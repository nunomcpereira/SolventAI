import "server-only";
import { createHash } from "node:crypto";
import { readFile, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { appNow, appTodayIso, getDb } from "./db.js";
import { emitChange } from "./changeEvents.js";
import {
  createRecurringExpense,
  createRecurringIncome,
  deleteRecurringExpense,
  deleteRecurringIncome,
  listRecurringExpenses,
  listRecurringIncomes,
  updateRecurringExpense,
  updateRecurringIncome,
} from "./recurringItemsService.js";
import { type Expense } from "../../domain/expenses/expense.js";
import { createSqliteAccountRepository, createSqlitePayslipRepository } from "../db/repositories/index.js";
import {
  type PayslipFigures,
  type PayslipRecord,
  type PayslipRepository,
  type PayslipStatus,
  type PayslipStorage,
} from "../db/repositories/sqlitePayslipRepository.js";
import { extractPdfRows, PdfPasswordError } from "../payslips/extractRows.js";
import {
  CareerStatementParseError,
  parseCareerStatement,
  parsePayslip,
  PayslipParseError,
  summarizeYears,
  detectExtraPay,
  expectedTaxSettlement,
  nextOccurrence,
  type DeclaredYear,
  type ExtraPay,
  type ExpectedTaxSettlement,
  type PayslipLine,
  type TaxYear,
  type YearSummaries,
} from "../../engine/payslips/index.js";
import {
  buildIncomeHistory,
  estimateMonthlySalary,
  type IncomeHistory,
  type PayslipFiguresInput,
  type SalaryEstimate,
} from "../../engine/payslips/incomeHistory.js";
import { Money } from "../../engine/money/money.js";
import { getPayslipPdfPassword, setPayslipPdfPassword } from "./preferencesService.js";
import { type Income } from "../../domain/income/income.js";

/**
 * Payslips come from a folder on this machine (e.g. a synced cloud-drive folder of monthly
 * PDFs). Every scan walks the folder, re-reads only files that changed since the last
 * scan, and replaces the stored set, so the app always mirrors the folder.
 */

const MAX_DEPTH = 4;
const TAX_SETTLEMENT_ROLE = "tax_settlement";
const SCOPE = "payslips";

export type PayslipErrorCode = "not_found" | "not_directory" | "not_absolute";

export class PayslipFolderError extends Error {
  constructor(
    public readonly code: PayslipErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "PayslipFolderError";
  }
}

/** Why a file couldn't be used: a PayslipParseError code, "password" or "read_error". */
export type UnreadableReason = "unknown_layout" | "no_lines" | "password" | "read_error";

function expandHome(path: string): string {
  const trimmed = path.trim();
  if (trimmed === "~") return homedir();
  if (trimmed.startsWith("~/")) return join(homedir(), trimmed.slice(2));
  return trimmed;
}

/**
 * The folder used until one is set in the settings, from SOLVENT_PAYSLIP_FOLDER (kept in
 * .env.local, out of the repository, since it is a path on the user's own machine).
 */
export function defaultPayslipFolder(): string | undefined {
  const value = process.env["SOLVENT_PAYSLIP_FOLDER"]?.trim();
  return value ? resolve(expandHome(value)) : undefined;
}

/** The folder in use: the one set in the settings, else the default. Undefined when switched off. */
async function currentFolder(): Promise<{ path: string; lastScanAt?: string } | undefined> {
  const repo = createSqlitePayslipRepository(await getDb());
  const stored = repo.getFolder();
  if (stored) return stored.path === "" ? undefined : stored;
  const fallback = defaultPayslipFolder();
  if (!fallback) return undefined;
  repo.setFolder(fallback);
  return { path: fallback };
}

export async function setPayslipFolder(rawPath: string): Promise<string> {
  const expanded = expandHome(rawPath);
  if (!isAbsolute(expanded)) throw new PayslipFolderError("not_absolute", "Use a full path");
  const path = resolve(expanded);
  let info;
  try {
    info = await stat(path);
  } catch {
    throw new PayslipFolderError("not_found", "Folder not found");
  }
  if (!info.isDirectory()) throw new PayslipFolderError("not_directory", "Not a folder");
  createSqlitePayslipRepository(await getDb()).setFolder(path);
  await scanPayslips();
  return path;
}

/** Switches payslip reading off (an empty folder), so the default isn't picked up again. */
export async function clearPayslipFolder(): Promise<void> {
  const repo = createSqlitePayslipRepository(await getDb());
  repo.setFolder("");
  repo.pruneFiles(new Set());
  emitChange(SCOPE);
}

/**
 * Where payslip PDFs live: only in the folder ("reference"), or also as a copy in the
 * database ("database"), so they can be downloaded, and go into backups, even when the
 * folder isn't available. Either way the folder stays the source: a payslip deleted
 * there is dropped here on the next read.
 */
export async function setPayslipStorage(storage: PayslipStorage): Promise<void> {
  const repo = createSqlitePayslipRepository(await getDb());
  repo.setStorage(storage);
  if (storage === "reference") repo.pruneFiles(new Set());
  else await scanPayslips();
  emitChange(SCOPE);
}

/** Copies in the database follow the storage choice and the payslips currently read. */
async function syncStoredFiles(repo: PayslipRepository, root: string, records: readonly PayslipRecord[]): Promise<void> {
  if (repo.getStorage() === "reference") {
    repo.pruneFiles(new Set());
    return;
  }
  const excluded = repo.excludedHashes();
  const keep = new Set(
    records.filter((r) => (r.status === "ok" || r.status === "mismatch") && r.contentHash && !excluded.has(r.contentHash)).map((r) => r.contentHash),
  );
  const stored = repo.storedFileHashes();
  for (const r of records) {
    if (!keep.has(r.contentHash) || stored.has(r.contentHash)) continue;
    try {
      const bytes = new Uint8Array(await readFile(join(root, r.filePath)));
      if (createHash("sha256").update(bytes).digest("hex") === r.contentHash) {
        repo.saveFile(r.contentHash, bytes);
        stored.add(r.contentHash);
      }
    } catch {
      // Unavailable right now; the next read tries again.
    }
  }
  repo.pruneFiles(keep);
}

/** For the settings page: the folder set, whether reading is off, and the default. */
export async function getPayslipFolderSetting(): Promise<{
  folder?: string;
  disabled: boolean;
  defaultFolder?: string;
  storage: PayslipStorage;
  storedFiles: { count: number; bytes: number };
}> {
  const repo = createSqlitePayslipRepository(await getDb());
  const stored = repo.getFolder();
  const defaultFolder = defaultPayslipFolder();
  return {
    storage: repo.getStorage(),
    storedFiles: repo.storedFilesSize(),
    ...(stored && stored.path !== "" ? { folder: stored.path } : !stored && defaultFolder ? { folder: defaultFolder } : {}),
    disabled: stored?.path === "",
    ...(defaultFolder ? { defaultFolder } : {}),
  };
}

async function listPdfs(root: string, dir = root, depth = 0): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const out: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory() && depth < MAX_DEPTH) out.push(...(await listPdfs(root, full, depth + 1)));
    else if (entry.isFile() && /\.pdf$/i.test(entry.name)) out.push(relative(root, full).split(sep).join("/"));
  }
  return out;
}

function figuresOf(parsed: ReturnType<typeof parsePayslip>): PayslipFigures {
  return {
    layout: parsed.layout,
    ...(parsed.period ? { period: parsed.period } : {}),
    ...(parsed.payDate ? { payDate: parsed.payDate.toString() } : {}),
    ...(parsed.employer ? { employer: parsed.employer } : {}),
    currency: parsed.currency,
    grossMinorUnits: parsed.gross.minorUnits.toString(),
    deductionsMinorUnits: parsed.deductions.minorUnits.toString(),
    irsMinorUnits: parsed.irs.minorUnits.toString(),
    socialSecurityMinorUnits: parsed.socialSecurity.minorUnits.toString(),
    pensionMinorUnits: parsed.pension.minorUnits.toString(),
    mealCardMinorUnits: parsed.mealCard.minorUnits.toString(),
    netTotalMinorUnits: parsed.netTotal.minorUnits.toString(),
    netBankMinorUnits: parsed.netBank.minorUnits.toString(),
    linesJson: JSON.stringify(
      parsed.lines.map((l) => ({ ...(l.code ? { code: l.code } : {}), label: l.label, kind: l.kind, category: l.category, amount: l.amount.minorUnits.toString() })),
    ),
  };
}

/** "2025/03 - Março.pdf" → "2025-03": the archive convention of a year folder and a month-numbered file. */
function periodFromPath(filePath: string): string | undefined {
  const m = /(?:^|\/)((?:19|20)\d{2})\/(\d{2})\b[^/]*$/.exec(filePath);
  return m && Number(m[2]) >= 1 && Number(m[2]) <= 12 ? `${m[1]}-${m[2]}` : undefined;
}

async function readPayslip(root: string, filePath: string, size: number, mtimeMs: number, scannedAt: string, password?: string): Promise<PayslipRecord> {
  const bytes = new Uint8Array(await readFile(join(root, filePath)));
  const base = { filePath, fileSize: size, fileMtimeMs: mtimeMs, contentHash: createHash("sha256").update(bytes).digest("hex"), scannedAt };
  try {
    const parsed = parsePayslip(await extractPdfRows(bytes, password));
    const figures = figuresOf(parsed);
    const period = figures.period ?? periodFromPath(filePath);
    return { ...base, status: parsed.check.ok ? "ok" : "mismatch", figures: { ...figures, ...(period ? { period } : {}) } };
  } catch (error) {
    const reason: UnreadableReason =
      error instanceof PayslipParseError ? error.code : error instanceof PdfPasswordError ? "password" : "read_error";
    return { ...base, status: "unreadable", error: reason };
  }
}

let running: Promise<void> | undefined;

/** Brings the stored payslips in line with the folder. Concurrent calls share one scan. */
export async function scanPayslips(): Promise<void> {
  running ??= doScan().finally(() => {
    running = undefined;
  });
  return running;
}

async function doScan(): Promise<void> {
  const repo = createSqlitePayslipRepository(await getDb());
  const folder = await currentFolder();
  if (!folder) return;
  let files: string[];
  try {
    files = (await listPdfs(folder.path)).sort((a, b) => a.localeCompare(b));
  } catch {
    // Folder unavailable (unmounted drive, sync client off): keep what was read before.
    return;
  }
  const scannedAt = (await appNow()).toISOString();
  const password = await getPayslipPdfPassword();
  const previous = new Map(repo.list().map((r) => [r.filePath, r]));
  const records: PayslipRecord[] = [];
  let changed = previous.size !== files.length;
  for (const filePath of files) {
    let info;
    try {
      info = await stat(join(folder.path, filePath));
    } catch {
      changed = true;
      continue;
    }
    const old = previous.get(filePath);
    // A locked file is read again once there's a password to try.
    const retryLocked = old?.error === "password" && password !== undefined;
    if (old && !retryLocked && old.status !== "duplicate" && old.fileSize === info.size && old.fileMtimeMs === Math.trunc(info.mtimeMs)) {
      records.push(old);
      continue;
    }
    changed = true;
    try {
      records.push(await readPayslip(folder.path, filePath, info.size, Math.trunc(info.mtimeMs), scannedAt, password));
    } catch {
      records.push({ filePath, fileSize: info.size, fileMtimeMs: Math.trunc(info.mtimeMs), contentHash: "", status: "unreadable", error: "read_error", scannedAt });
    }
  }
  // The same file saved twice (a copy under another name or folder) counts once.
  const firstByHash = new Map<string, string>();
  for (const r of records) {
    if (!r.contentHash) continue;
    const first = firstByHash.get(r.contentHash);
    if (first === undefined) firstByHash.set(r.contentHash, r.filePath);
    else if (r.status !== "duplicate" || r.error !== first) {
      r.status = "duplicate";
      r.error = first;
      changed = true;
    }
  }
  if (changed) repo.replaceAll(records);
  await syncStoredFiles(repo, folder.path, records);
  repo.markScanned(scannedAt);
  if (changed) emitChange(SCOPE);
}

export interface StoredPayslip {
  filePath: string;
  /** The file's content hash: identifies it for download without putting its path in a URL. */
  fileId: string;
  period: string;
  payDate?: string;
  employer?: string;
  layout: string;
  gross: Money;
  deductions: Money;
  irs: Money;
  socialSecurity: Money;
  pension: Money;
  mealCard: Money;
  netTotal: Money;
  netBank: Money;
  lines: (Omit<PayslipLine, "amount"> & { amount: Money })[];
}

function toStored(record: PayslipRecord): StoredPayslip | undefined {
  const f = record.figures;
  if (!f?.period) return undefined;
  const m = (units: string) => Money.fromMinorUnits(BigInt(units), f.currency);
  const lines = (JSON.parse(f.linesJson) as { code?: string; label: string; kind: PayslipLine["kind"]; category: PayslipLine["category"]; amount: string }[]).map(
    (l) => ({ ...l, amount: m(l.amount) }),
  );
  return {
    filePath: record.filePath,
    fileId: record.contentHash,
    period: f.period,
    ...(f.payDate ? { payDate: f.payDate } : {}),
    ...(f.employer ? { employer: f.employer } : {}),
    layout: f.layout,
    gross: m(f.grossMinorUnits),
    deductions: m(f.deductionsMinorUnits),
    irs: m(f.irsMinorUnits),
    socialSecurity: m(f.socialSecurityMinorUnits),
    pension: m(f.pensionMinorUnits),
    mealCard: m(f.mealCardMinorUnits),
    netTotal: m(f.netTotalMinorUnits),
    netBank: m(f.netBankMinorUnits),
    lines,
  };
}

export interface PayslipProblem {
  filePath: string;
  status: Exclude<PayslipStatus, "ok">;
  /** UnreadableReason for "unreadable", the original file for "duplicate". */
  detail?: string;
  /** Content hash, to ignore the file (leave it out like an excluded payslip). */
  fileId?: string;
}

/** A payslip the user left out of the history; its file stays in the folder. */
export interface ExcludedPayslip {
  filePath: string;
  fileId: string;
  period?: string;
}

export interface IncomeView {
  folder?: string;
  lastScanAt?: string;
  counts: Record<PayslipStatus, number>;
  problems: PayslipProblem[];
  excluded: ExcludedPayslip[];
  /** Years from the Social Security career statement, and when it was imported. */
  declared: DeclaredYear[];
  declaredImportedAt?: string;
  /** Years from the IRS returns (Finanças), and when they were imported. */
  taxYears: TaxYear[];
  taxImportedAt?: string;
  /** One row per year from the payslips and the statement (see summarizeYears). */
  summary: YearSummaries;
  /** Built from the payslips that reconcile with their printed net. */
  history?: IncomeHistory;
  /** Every usable payslip, oldest first. */
  payslips: StoredPayslip[];
  /** Payslips of the latest month on record (more than one when a bonus came separately). */
  latest: StoredPayslip[];
  estimate?: SalaryEstimate;
  /** Current recurring salary items. */
  salaryItems: Income[];
  /** Pay beyond the regular salary found in the payslips (e.g. a yearly bonus). */
  extraPay?: ExtraPay;
  /** Yearly "bonus" income items already in the plan. */
  bonusItems: Income[];
  /** The IRS settlement to expect next, from the latest tax return. */
  taxSettlement?: ExpectedTaxSettlement;
  /** The yearly IRS settlement item this page put in the plan, if it's still there. */
  taxItem?: { kind: "income" | "expense"; item: Income | Expense };
  defaultAccountId?: string;
}

export async function getIncomeView(): Promise<IncomeView> {
  await scanPayslips();
  const db = await getDb();
  const repo = createSqlitePayslipRepository(db);
  const folder = await currentFolder();
  const records = folder ? repo.list() : [];
  const counts: Record<PayslipStatus, number> = { ok: 0, mismatch: 0, unreadable: 0, duplicate: 0 };
  const problems: PayslipProblem[] = [];
  const usable: StoredPayslip[] = [];
  const excludedHashes = repo.excludedHashes();
  const excluded: ExcludedPayslip[] = [];
  for (const r of records) {
    if (r.status !== "duplicate" && r.contentHash && excludedHashes.has(r.contentHash)) {
      excluded.push({ filePath: r.filePath, fileId: r.contentHash, ...(r.figures?.period ? { period: r.figures.period } : {}) });
      continue;
    }
    counts[r.status]++;
    if (r.status === "ok") {
      const stored = toStored(r);
      if (stored) usable.push(stored);
      else problems.push({ filePath: r.filePath, status: "unreadable", detail: "no_period", ...(r.contentHash ? { fileId: r.contentHash } : {}) });
    } else {
      problems.push({
        filePath: r.filePath,
        status: r.status,
        ...(r.error ? { detail: r.error } : {}),
        ...(r.contentHash && r.status !== "duplicate" ? { fileId: r.contentHash } : {}),
      });
    }
  }
  usable.sort((a, b) => a.period.localeCompare(b.period) || a.filePath.localeCompare(b.filePath));
  const history = usable.length > 0 ? buildIncomeHistory(usable as PayslipFiguresInput[], usable[0]!.gross.currency) : undefined;
  const lastPeriod = usable.at(-1)?.period;
  const [incomes, expenses, accounts] = await Promise.all([listRecurringIncomes(), listRecurringExpenses(), createSqliteAccountRepository(db).list()]);
  const estimate = history ? estimateMonthlySalary(history) : undefined;
  const declaredRows = repo.listDeclaredYears();
  const declared: DeclaredYear[] = declaredRows.map((r) => ({ year: r.year, days: r.days, gross: Money.fromMinorUnits(BigInt(r.grossMinorUnits), r.currency) }));
  const taxRows = repo.listTaxYears();
  const taxYears: TaxYear[] = taxRows.map((r) => {
    const m = (units: string) => Money.fromMinorUnits(BigInt(units), r.currency);
    return {
      year: r.year,
      gross: m(r.grossMinorUnits),
      withheld: m(r.withheldMinorUnits),
      socialSecurity: m(r.socialSecurityMinorUnits),
      ...(r.householdResultMinorUnits !== undefined ? { householdResult: m(r.householdResultMinorUnits) } : {}),
      ...(r.joint !== undefined ? { joint: r.joint } : {}),
    };
  });
  const summary = summarizeYears(history, declared, history?.currency ?? declared[0]?.gross.currency ?? "EUR", taxYears);
  const extraPay = history ? detectExtraPay(history) : undefined;
  const taxLink = repo.getPlanLink(TAX_SETTLEMENT_ROLE);
  const taxSettlement = expectedTaxSettlement(taxYears);
  const defaultAccount = accounts.find((a) => a.isDefault && a.active) ?? accounts.find((a) => a.active);
  const linkedTaxItem = taxLink ? (taxLink.kind === "income" ? incomes : expenses).find((i) => i.id === taxLink.itemId) : undefined;
  const taxItem = taxLink && linkedTaxItem ? { kind: taxLink.kind, item: linkedTaxItem } : undefined;
  return {
    ...(folder ? { folder: folder.path } : {}),
    ...(folder?.lastScanAt ? { lastScanAt: folder.lastScanAt } : {}),
    counts,
    problems,
    excluded,
    declared,
    taxYears,
    ...(taxRows.at(-1) ? { taxImportedAt: taxRows.reduce((a, r) => (r.importedAt > a ? r.importedAt : a), "") } : {}),
    ...(declaredRows[0] ? { declaredImportedAt: declaredRows[0].importedAt } : {}),
    summary,
    ...(history ? { history } : {}),
    payslips: usable,
    latest: usable.filter((p) => p.period === lastPeriod),
    ...(estimate ? { estimate } : {}),
    salaryItems: incomes.filter((i) => i.category === "salary"),
    ...(extraPay ? { extraPay } : {}),
    bonusItems: incomes.filter((i) => i.category === "bonus" && i.frequency === "annual"),
    ...(taxSettlement ? { taxSettlement } : {}),
    ...(taxItem ? { taxItem } : {}),
    ...(defaultAccount ? { defaultAccountId: defaultAccount.id } : {}),
  };
}

/**
 * The original PDF of a payslip: the copy in the database when payslips are stored there,
 * else the file in the folder. Undefined when the id is unknown, the file is gone or has changed
 * since it was read, or the stored path would lead outside the folder.
 */
export async function readPayslipFile(fileId: string): Promise<{ fileName: string; bytes: Uint8Array } | undefined> {
  if (!/^[0-9a-f]{64}$/.test(fileId)) return undefined;
  const folder = await currentFolder();
  if (!folder) return undefined;
  const repo = createSqlitePayslipRepository(await getDb());
  const record = repo.list().find((r) => r.contentHash === fileId && r.status !== "duplicate");
  if (!record) return undefined;
  const fileName = record.filePath.split("/").pop()!;
  const copy = repo.getStorage() === "database" ? repo.getFile(fileId) : undefined;
  if (copy) return { fileName, bytes: copy };
  const full = resolve(folder.path, record.filePath);
  if (!full.startsWith(folder.path + sep)) return undefined;
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await readFile(full));
  } catch {
    return undefined;
  }
  if (createHash("sha256").update(bytes).digest("hex") !== fileId) return undefined;
  return { fileName, bytes };
}

/**
 * Leaves a payslip out of the history, the estimate and the database copies (e.g. a lone
 * bonus payslip that misrepresents its year). The PDF in the folder is never touched, and
 * the exclusion follows the file's content, so it survives renames and rescans.
 */
export async function excludePayslip(fileId: string): Promise<void> {
  if (!/^[0-9a-f]{64}$/.test(fileId)) throw new Error("Invalid payslip id");
  const repo = createSqlitePayslipRepository(await getDb());
  repo.exclude(fileId, (await appNow()).toISOString());
  repo.pruneFiles(new Set([...repo.storedFileHashes()].filter((h) => h !== fileId)));
  emitChange(SCOPE);
}

/** Puts an excluded payslip back into the history. */
export async function includePayslip(fileId: string): Promise<void> {
  if (!/^[0-9a-f]{64}$/.test(fileId)) throw new Error("Invalid payslip id");
  const repo = createSqlitePayslipRepository(await getDb());
  repo.include(fileId);
  const folder = await currentFolder();
  if (folder) await syncStoredFiles(repo, folder.path, repo.list());
  emitChange(SCOPE);
}

export type CareerStatementErrorCode = "not_a_statement" | "no_years" | "unreadable";

export class CareerStatementError extends Error {
  constructor(public readonly code: CareerStatementErrorCode) {
    super(code);
    this.name = "CareerStatementError";
  }
}

/**
 * Reads a Social Security yearly career statement (PDF) and keeps its year rows, replacing
 * any earlier statement. Returns the number of years read.
 */
export async function importCareerStatement(bytes: Uint8Array): Promise<number> {
  let years: DeclaredYear[];
  try {
    years = parseCareerStatement(await extractPdfRows(bytes));
  } catch (error) {
    if (error instanceof CareerStatementParseError) throw new CareerStatementError(error.code);
    throw new CareerStatementError("unreadable");
  }
  createSqlitePayslipRepository(await getDb()).replaceDeclaredYears(
    years.map((y) => ({ year: y.year, days: y.days, grossMinorUnits: y.gross.minorUnits.toString(), currency: y.gross.currency })),
    (await appNow()).toISOString(),
  );
  emitChange(SCOPE);
  return years.length;
}

export class TaxYearsError extends Error {
  constructor() {
    super("invalid_tax_file");
    this.name = "TaxYearsError";
  }
}

const AMOUNT = /^-?\d{1,9}(\.\d{1,2})?$/;

/**
 * Imports yearly figures from the IRS returns, as JSON: an array of
 * { year, gross, withheld, socialSecurity, householdResult?, joint? } with amounts as
 * decimal strings in euros (householdResult: refund positive, payment negative). Years
 * in the file replace the same years already stored. Returns the number of years read.
 */
export async function importTaxYears(text: string, currency = "EUR"): Promise<number> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new TaxYearsError();
  }
  if (!Array.isArray(data) || data.length === 0) throw new TaxYearsError();
  const minor = (v: unknown) => {
    const s = typeof v === "number" ? v.toFixed(2) : String(v ?? "");
    if (!AMOUNT.test(s)) throw new TaxYearsError();
    return Money.fromDecimalString(s, currency).minorUnits.toString();
  };
  const years = data.map((raw) => {
    const r = raw as Record<string, unknown>;
    const year = Number(r["year"]);
    if (!Number.isInteger(year) || year < 1990 || year > 2100) throw new TaxYearsError();
    return {
      year,
      grossMinorUnits: minor(r["gross"]),
      withheldMinorUnits: minor(r["withheld"]),
      socialSecurityMinorUnits: minor(r["socialSecurity"]),
      ...(r["householdResult"] !== undefined ? { householdResultMinorUnits: minor(r["householdResult"]) } : {}),
      ...(typeof r["joint"] === "boolean" ? { joint: r["joint"] } : {}),
      currency,
    };
  });
  createSqlitePayslipRepository(await getDb()).saveTaxYears(years, (await appNow()).toISOString());
  emitChange(SCOPE);
  return years.length;
}

export async function clearTaxYears(): Promise<void> {
  createSqlitePayslipRepository(await getDb()).saveTaxYears([], (await appNow()).toISOString(), true);
  emitChange(SCOPE);
}

export async function clearCareerStatement(): Promise<void> {
  createSqlitePayslipRepository(await getDb()).replaceDeclaredYears([], (await appNow()).toISOString());
  emitChange(SCOPE);
}

/**
 * Puts a yearly extra (e.g. the bonus) in the plan: a yearly "bonus" income in its month,
 * on the default account, from its next occurrence. Updates the given item instead.
 */
export async function applyExtraPay(month: number, incomeId?: string): Promise<void> {
  const view = await getIncomeView();
  const extra = view.extraPay?.months.find((m) => m.month === month);
  if (!extra) throw new Error("No extra pay in that month");
  const amount = extra.latest.toDecimalString();
  const currency = extra.latest.currency;
  const startDate = nextOccurrence(month, await appTodayIso());
  const existing = incomeId ? view.bonusItems.find((i) => i.id === incomeId && i.startDate.month === month) : undefined;
  if (incomeId && !existing) throw new Error("Bonus item not found in that month");
  if (existing) {
    await updateRecurringIncome(existing.id, {
      accountId: existing.accountId,
      amount,
      currency,
      frequency: "annual",
      startDate,
      ...(existing.endDate ? { endDate: existing.endDate.toString() } : {}),
      category: "bonus",
    });
  } else {
    if (!view.defaultAccountId) throw new Error("No account to put the bonus in");
    await createRecurringIncome({ accountId: view.defaultAccountId, amount, currency, frequency: "annual", startDate, category: "bonus" });
  }
  emitChange(SCOPE);
}

/**
 * Puts the expected IRS settlement in the plan: a yearly refund (income) or payment
 * (expense), category "government", from its next occurrence. Replaces an existing one.
 */
export async function applyTaxSettlement(): Promise<void> {
  const view = await getIncomeView();
  const s = view.taxSettlement;
  if (!s) throw new Error("No tax data");
  if (!view.defaultAccountId) throw new Error("No account for the settlement");
  const isRefund = s.amount.isPositive();
  const kind = isRefund ? "income" : "expense";
  const current = view.taxItem;
  const input = {
    accountId: current?.item.accountId ?? view.defaultAccountId,
    amount: s.amount.abs().toDecimalString(),
    currency: s.amount.currency,
    frequency: "annual" as const,
    startDate: nextOccurrence(s.month, await appTodayIso()),
    category: "government" as const,
  };
  let itemId: string;
  if (current && current.kind === kind) {
    itemId = current.item.id;
    if (isRefund) await updateRecurringIncome(itemId, input);
    else await updateRecurringExpense(itemId, input);
  } else {
    // A refund became a payment (or the reverse): replace this page's own item.
    if (current) await (current.kind === "income" ? deleteRecurringIncome(current.item.id) : deleteRecurringExpense(current.item.id));
    itemId = (isRefund ? await createRecurringIncome(input) : await createRecurringExpense(input)).id;
  }
  createSqlitePayslipRepository(await getDb()).setPlanLink(TAX_SETTLEMENT_ROLE, kind, itemId);
  emitChange(SCOPE);
}

function nextMonthStart(period: string): string {
  const [y, m] = period.split("-").map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
}

/**
 * Sets the recurring salary to the payslip estimate: updates the given salary item's
 * amount, or creates a monthly salary item on the default account from next month on.
 */
export async function applySalaryEstimate(incomeId?: string): Promise<void> {
  const view = await getIncomeView();
  const estimate = view.estimate;
  if (!estimate) throw new Error("No payslips to estimate the salary from");
  const amount = estimate.netBank.toDecimalString();
  const currency = estimate.netBank.currency;
  const existing = incomeId ? view.salaryItems.find((i) => i.id === incomeId) : undefined;
  if (incomeId && !existing) throw new Error("Salary item not found");
  if (existing) {
    await updateRecurringIncome(existing.id, {
      accountId: existing.accountId,
      amount,
      currency,
      // The estimate is a monthly amount.
      frequency: "monthly",
      startDate: existing.startDate.toString(),
      ...(existing.endDate ? { endDate: existing.endDate.toString() } : {}),
      category: existing.category,
    });
  } else {
    if (!view.defaultAccountId) throw new Error("No account to put the salary in");
    await createRecurringIncome({
      accountId: view.defaultAccountId,
      amount,
      currency,
      frequency: "monthly",
      startDate: nextMonthStart(estimate.basis.at(-1)!),
      category: "salary",
    });
  }
  emitChange(SCOPE);
}

/** Saves (or, when empty, removes) the password for locked payslip PDFs and reads them again. */
export async function setPayslipPassword(password: string): Promise<void> {
  await setPayslipPdfPassword(password);
  await scanPayslips();
  emitChange(SCOPE);
}

/** Whether a password for locked payslips is saved (the password itself is never shown). */
export async function hasPayslipPassword(): Promise<boolean> {
  return (await getPayslipPdfPassword()) !== undefined;
}
