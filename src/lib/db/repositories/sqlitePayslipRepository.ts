import { type Database } from "../client.js";

/**
 * Payslips read from the user's payslip folder: the folder itself and what each PDF in it
 * parsed to. Raw source data like bank imports: not in entity_history, rebuilt from the
 * folder on every scan. Rows are keyed by the file's path relative to the folder.
 */

export type PayslipStatus = "ok" | "mismatch" | "unreadable" | "duplicate";

export interface PayslipFigures {
  layout: string;
  period?: string;
  payDate?: string;
  employer?: string;
  currency: string;
  grossMinorUnits: string;
  deductionsMinorUnits: string;
  irsMinorUnits: string;
  socialSecurityMinorUnits: string;
  pensionMinorUnits: string;
  mealCardMinorUnits: string;
  netTotalMinorUnits: string;
  netBankMinorUnits: string;
  linesJson: string;
}

export interface PayslipRecord {
  filePath: string;
  fileSize: number;
  fileMtimeMs: number;
  contentHash: string;
  status: PayslipStatus;
  /** Why the file could not be read (status "unreadable"), or the path it duplicates. */
  error?: string;
  figures?: PayslipFigures;
  scannedAt: string;
}

/** "reference": PDFs stay in the folder only; "database": a copy of each PDF is kept here too. */
export type PayslipStorage = "reference" | "database";

export interface TaxYearRecord {
  year: number;
  grossMinorUnits: string;
  withheldMinorUnits: string;
  socialSecurityMinorUnits: string;
  householdResultMinorUnits?: string;
  joint?: boolean;
  currency: string;
  importedAt: string;
}

export interface PayslipFolderRecord {
  path: string;
  lastScanAt?: string;
}

interface PayslipRow {
  file_path: string;
  file_size: number;
  file_mtime_ms: number;
  content_hash: string;
  status: PayslipStatus;
  error: string | null;
  layout: string | null;
  period: string | null;
  pay_date: string | null;
  employer: string | null;
  currency: string | null;
  gross_minor_units: string | null;
  deductions_minor_units: string | null;
  irs_minor_units: string | null;
  social_security_minor_units: string | null;
  pension_minor_units: string | null;
  meal_card_minor_units: string | null;
  net_total_minor_units: string | null;
  net_bank_minor_units: string | null;
  lines_json: string | null;
  scanned_at: string;
}

function toRecord(row: PayslipRow): PayslipRecord {
  const figures: PayslipFigures | undefined =
    row.layout !== null && row.gross_minor_units !== null
      ? {
          layout: row.layout,
          ...(row.period !== null ? { period: row.period } : {}),
          ...(row.pay_date !== null ? { payDate: row.pay_date } : {}),
          ...(row.employer !== null ? { employer: row.employer } : {}),
          currency: row.currency ?? "EUR",
          grossMinorUnits: row.gross_minor_units,
          deductionsMinorUnits: row.deductions_minor_units ?? "0",
          irsMinorUnits: row.irs_minor_units ?? "0",
          socialSecurityMinorUnits: row.social_security_minor_units ?? "0",
          pensionMinorUnits: row.pension_minor_units ?? "0",
          mealCardMinorUnits: row.meal_card_minor_units ?? "0",
          netTotalMinorUnits: row.net_total_minor_units ?? "0",
          netBankMinorUnits: row.net_bank_minor_units ?? "0",
          linesJson: row.lines_json ?? "[]",
        }
      : undefined;
  return {
    filePath: row.file_path,
    fileSize: row.file_size,
    fileMtimeMs: row.file_mtime_ms,
    contentHash: row.content_hash,
    status: row.status,
    ...(row.error !== null ? { error: row.error } : {}),
    ...(figures ? { figures } : {}),
    scannedAt: row.scanned_at,
  };
}

export function createSqlitePayslipRepository(db: Database) {
  return {
    getFolder(): PayslipFolderRecord | undefined {
      const row = db.prepare("SELECT path, last_scan_at FROM payslip_folder WHERE id = 1").get() as
        | { path: string; last_scan_at: string | null }
        | undefined;
      return row ? { path: row.path, ...(row.last_scan_at !== null ? { lastScanAt: row.last_scan_at } : {}) } : undefined;
    },

    /** Sets the folder ("" = reading switched off); a different folder drops everything read from the old one. */
    setFolder(path: string): void {
      const current = this.getFolder();
      db.exec("BEGIN");
      try {
        if (current && current.path !== path) db.exec("DELETE FROM payslips");
        db.prepare(
          "INSERT INTO payslip_folder (id, path) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET path = excluded.path, last_scan_at = CASE WHEN payslip_folder.path = excluded.path THEN payslip_folder.last_scan_at ELSE NULL END",
        ).run(path);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },

    getStorage(): PayslipStorage {
      const row = db.prepare("SELECT storage FROM payslip_settings WHERE id = 1").get() as { storage: string } | undefined;
      return row?.storage === "database" ? "database" : "reference";
    },

    setStorage(storage: PayslipStorage): void {
      db.prepare("INSERT INTO payslip_settings (id, storage) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET storage = excluded.storage").run(storage);
    },

    /** Content hashes of the PDFs stored in the database. */
    storedFileHashes(): Set<string> {
      const rows = db.prepare("SELECT content_hash FROM payslip_files").all() as { content_hash: string }[];
      return new Set(rows.map((r) => r.content_hash));
    },

    saveFile(contentHash: string, bytes: Uint8Array): void {
      db.prepare("INSERT OR IGNORE INTO payslip_files (content_hash, bytes) VALUES (?, ?)").run(contentHash, bytes);
    },

    getFile(contentHash: string): Uint8Array | undefined {
      const row = db.prepare("SELECT bytes FROM payslip_files WHERE content_hash = ?").get(contentHash) as { bytes: Uint8Array } | undefined;
      return row ? new Uint8Array(row.bytes) : undefined;
    },

    /** Removes stored PDFs whose hash isn't in `keep` (all of them when `keep` is empty). */
    pruneFiles(keep: ReadonlySet<string>): void {
      for (const hash of this.storedFileHashes()) {
        if (!keep.has(hash)) db.prepare("DELETE FROM payslip_files WHERE content_hash = ?").run(hash);
      }
    },

    /** Count and total size of the stored PDFs. */
    storedFilesSize(): { count: number; bytes: number } {
      const row = db.prepare("SELECT COUNT(*) AS count, COALESCE(SUM(LENGTH(bytes)), 0) AS bytes FROM payslip_files").get() as { count: number; bytes: number };
      return { count: Number(row.count), bytes: Number(row.bytes) };
    },

    /** Content hashes of payslips left out of the history (the file stays in the folder). */
    excludedHashes(): Set<string> {
      const rows = db.prepare("SELECT content_hash FROM payslip_exclusions").all() as { content_hash: string }[];
      return new Set(rows.map((r) => r.content_hash));
    },

    exclude(contentHash: string, at: string): void {
      db.prepare("INSERT OR IGNORE INTO payslip_exclusions (content_hash, excluded_at) VALUES (?, ?)").run(contentHash, at);
    },

    include(contentHash: string): void {
      db.prepare("DELETE FROM payslip_exclusions WHERE content_hash = ?").run(contentHash);
    },

    /** Years from the Social Security career statement, oldest first. */
    listDeclaredYears(): { year: number; days: number; grossMinorUnits: string; currency: string; importedAt: string }[] {
      const rows = db.prepare("SELECT year, days, gross_minor_units, currency, imported_at FROM declared_career_years ORDER BY year").all() as {
        year: number;
        days: number;
        gross_minor_units: string;
        currency: string;
        imported_at: string;
      }[];
      return rows.map((r) => ({ year: Number(r.year), days: Number(r.days), grossMinorUnits: r.gross_minor_units, currency: r.currency, importedAt: r.imported_at }));
    },

    /** Replaces the declared years with a newer statement's (empty = remove). */
    replaceDeclaredYears(years: readonly { year: number; days: number; grossMinorUnits: string; currency: string }[], at: string): void {
      const insert = db.prepare("INSERT INTO declared_career_years (year, days, gross_minor_units, currency, imported_at) VALUES (?, ?, ?, ?, ?)");
      db.exec("BEGIN");
      try {
        db.exec("DELETE FROM declared_career_years");
        for (const y of years) insert.run(y.year, y.days, y.grossMinorUnits, y.currency, at);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },

    /** Years from the IRS returns, oldest first. */
    listTaxYears(): TaxYearRecord[] {
      const rows = db
        .prepare(
          "SELECT year, gross_minor_units, withheld_minor_units, social_security_minor_units, household_result_minor_units, joint, currency, imported_at FROM tax_years ORDER BY year",
        )
        .all() as {
        year: number;
        gross_minor_units: string;
        withheld_minor_units: string;
        social_security_minor_units: string;
        household_result_minor_units: string | null;
        joint: number | null;
        currency: string;
        imported_at: string;
      }[];
      return rows.map((r) => ({
        year: Number(r.year),
        grossMinorUnits: r.gross_minor_units,
        withheldMinorUnits: r.withheld_minor_units,
        socialSecurityMinorUnits: r.social_security_minor_units,
        ...(r.household_result_minor_units !== null ? { householdResultMinorUnits: r.household_result_minor_units } : {}),
        ...(r.joint !== null ? { joint: r.joint === 1 } : {}),
        currency: r.currency,
        importedAt: r.imported_at,
      }));
    },

    /** Adds or replaces the given years (other years stay); an empty list with `clear` removes all. */
    saveTaxYears(years: readonly Omit<TaxYearRecord, "importedAt">[], at: string, clear = false): void {
      const upsert = db.prepare(
        `INSERT INTO tax_years (year, gross_minor_units, withheld_minor_units, social_security_minor_units, household_result_minor_units, joint, currency, imported_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(year) DO UPDATE SET gross_minor_units = excluded.gross_minor_units, withheld_minor_units = excluded.withheld_minor_units,
           social_security_minor_units = excluded.social_security_minor_units, household_result_minor_units = excluded.household_result_minor_units,
           joint = excluded.joint, currency = excluded.currency, imported_at = excluded.imported_at`,
      );
      db.exec("BEGIN");
      try {
        if (clear) db.exec("DELETE FROM tax_years");
        for (const y of years) {
          upsert.run(
            y.year,
            y.grossMinorUnits,
            y.withheldMinorUnits,
            y.socialSecurityMinorUnits,
            y.householdResultMinorUnits ?? null,
            y.joint === undefined ? null : y.joint ? 1 : 0,
            y.currency,
            at,
          );
        }
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },

    getPlanLink(role: string): { kind: "income" | "expense"; itemId: string } | undefined {
      const row = db.prepare("SELECT kind, item_id FROM payslip_plan_links WHERE role = ?").get(role) as { kind: string; item_id: string } | undefined;
      return row ? { kind: row.kind === "expense" ? "expense" : "income", itemId: row.item_id } : undefined;
    },

    setPlanLink(role: string, kind: "income" | "expense", itemId: string): void {
      db.prepare("INSERT INTO payslip_plan_links (role, kind, item_id) VALUES (?, ?, ?) ON CONFLICT(role) DO UPDATE SET kind = excluded.kind, item_id = excluded.item_id").run(
        role,
        kind,
        itemId,
      );
    },

    markScanned(at: string): void {
      db.prepare("UPDATE payslip_folder SET last_scan_at = ? WHERE id = 1").run(at);
    },

    list(): PayslipRecord[] {
      const rows = db.prepare("SELECT * FROM payslips ORDER BY period, file_path").all() as unknown as PayslipRow[];
      return rows.map(toRecord);
    },

    /** Replaces all stored payslips with `records` in one transaction. */
    replaceAll(records: readonly PayslipRecord[]): void {
      const insert = db.prepare(
        `INSERT INTO payslips (file_path, file_size, file_mtime_ms, content_hash, status, error, layout, period, pay_date, employer, currency,
           gross_minor_units, deductions_minor_units, irs_minor_units, social_security_minor_units, pension_minor_units, meal_card_minor_units,
           net_total_minor_units, net_bank_minor_units, lines_json, scanned_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      db.exec("BEGIN");
      try {
        db.exec("DELETE FROM payslips");
        for (const r of records) {
          const f = r.figures;
          insert.run(
            r.filePath,
            r.fileSize,
            r.fileMtimeMs,
            r.contentHash,
            r.status,
            r.error ?? null,
            f?.layout ?? null,
            f?.period ?? null,
            f?.payDate ?? null,
            f?.employer ?? null,
            f?.currency ?? null,
            f?.grossMinorUnits ?? null,
            f?.deductionsMinorUnits ?? null,
            f?.irsMinorUnits ?? null,
            f?.socialSecurityMinorUnits ?? null,
            f?.pensionMinorUnits ?? null,
            f?.mealCardMinorUnits ?? null,
            f?.netTotalMinorUnits ?? null,
            f?.netBankMinorUnits ?? null,
            f?.linesJson ?? null,
            r.scannedAt,
          );
        }
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

export type PayslipRepository = ReturnType<typeof createSqlitePayslipRepository>;
