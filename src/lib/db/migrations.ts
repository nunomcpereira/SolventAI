/**
 * Ordered, append-only migrations. Each entry's `sql` runs exactly once, tracked in
 * `schema_migrations`. Never edit a migration once it has shipped — add a new one.
 */
export interface Migration {
  id: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    id: "0001_init",
    sql: `
      CREATE TABLE accounts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        currency TEXT NOT NULL,
        initial_balance_minor_units TEXT NOT NULL,
        minimum_reserve_minor_units TEXT NOT NULL,
        active INTEGER NOT NULL
      );

      CREATE TABLE loans (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        principal_minor_units TEXT NOT NULL,
        currency TEXT NOT NULL,
        start_date TEXT NOT NULL,
        number_of_periods INTEGER NOT NULL,
        payment_frequency TEXT NOT NULL,
        amortization_type TEXT NOT NULL,
        day_count_convention TEXT NOT NULL,
        rate_json TEXT NOT NULL,
        source_account_id TEXT NOT NULL,
        prepayment_penalty_json TEXT NOT NULL
      );

      CREATE TABLE loan_fees (
        id TEXT PRIMARY KEY,
        loan_id TEXT NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
        description TEXT NOT NULL,
        amount_minor_units TEXT NOT NULL,
        currency TEXT NOT NULL,
        timing TEXT NOT NULL
      );

      CREATE TABLE incomes (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        amount_minor_units TEXT NOT NULL,
        currency TEXT NOT NULL,
        frequency TEXT NOT NULL,
        start_date TEXT NOT NULL,
        end_date TEXT,
        category TEXT NOT NULL,
        inflation_rule_json TEXT
      );

      CREATE TABLE expenses (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        amount_minor_units TEXT NOT NULL,
        currency TEXT NOT NULL,
        frequency TEXT NOT NULL,
        start_date TEXT NOT NULL,
        end_date TEXT,
        category TEXT NOT NULL,
        inflation_rule_json TEXT
      );

      CREATE TABLE exchange_rates (
        id TEXT PRIMARY KEY,
        from_currency TEXT NOT NULL,
        to_currency TEXT NOT NULL,
        rate TEXT NOT NULL,
        effective_date TEXT NOT NULL
      );

      CREATE TABLE settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        base_currency TEXT NOT NULL,
        rounding_mode TEXT NOT NULL,
        day_count_default TEXT NOT NULL,
        language TEXT NOT NULL,
        llm_endpoint TEXT NOT NULL,
        llm_enabled INTEGER NOT NULL,
        allow_cloud_llm_fallback INTEGER NOT NULL
      );
    `,
  },
  {
    id: "0002_contracts",
    sql: `
      CREATE TABLE contract_documents (
        id TEXT PRIMARY KEY,
        file_name TEXT NOT NULL,
        uploaded_at TEXT NOT NULL,
        source_type TEXT NOT NULL,
        page_count INTEGER,
        status TEXT NOT NULL
      );

      CREATE TABLE contract_extractions (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL REFERENCES contract_documents(id) ON DELETE CASCADE,
        extracted_at TEXT NOT NULL,
        fields_json TEXT NOT NULL
      );
    `,
  },
  {
    id: "0003_scenarios",
    sql: `
      CREATE TABLE scenarios (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        base_scenario_id TEXT,
        events_json TEXT NOT NULL
      );
    `,
  },
  {
    id: "0004_loan_contract_id",
    sql: `
      ALTER TABLE loans ADD COLUMN contract_document_id TEXT REFERENCES contract_documents(id) ON DELETE SET NULL;
    `,
  },
  {
    id: "0005_settings_type_labels",
    sql: `
      ALTER TABLE settings ADD COLUMN account_type_labels_json TEXT NOT NULL DEFAULT '{"checking":"Checking","savings":"Savings","emergency":"Emergency","investment":"Investment","other":"Other"}';
      ALTER TABLE settings ADD COLUMN loan_category_labels_json TEXT NOT NULL DEFAULT '{"mortgage":"Mortgage","auto":"Auto","personal":"Personal","consumer":"Consumer","student":"Student","other":"Other"}';
    `,
  },
  {
    id: "0006_settings_custom_categories",
    sql: `
      ALTER TABLE settings ADD COLUMN custom_loan_categories_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE settings ADD COLUMN custom_income_categories_json TEXT NOT NULL DEFAULT '[]';
    `,
  },
  {
    id: "0007_contract_chunk_progress",
    sql: `
      ALTER TABLE contract_documents ADD COLUMN chunk_total INTEGER;
      ALTER TABLE contract_documents ADD COLUMN chunk_done INTEGER;
      ALTER TABLE contract_documents ADD COLUMN chunk_label TEXT;
    `,
  },
  {
    id: "0008_contract_partial_fields",
    sql: `
      ALTER TABLE contract_documents ADD COLUMN partial_fields_json TEXT;
      ALTER TABLE contract_documents ADD COLUMN error TEXT;
    `,
  },
  {
    id: "0009_account_is_default",
    sql: `
      ALTER TABLE accounts ADD COLUMN is_default INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    id: "0010_entity_history",
    sql: `
      CREATE TABLE entity_history (
        id TEXT PRIMARY KEY,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        change_type TEXT NOT NULL,
        recorded_at TEXT NOT NULL,
        snapshot_json TEXT NOT NULL
      );

      CREATE INDEX idx_entity_history_lookup ON entity_history(entity_type, entity_id, recorded_at);
    `,
  },
  {
    id: "0011_contract_source_and_progress",
    sql: `
      ALTER TABLE contract_documents ADD COLUMN progress_at TEXT;
      ALTER TABLE contract_documents ADD COLUMN content_hash TEXT;
      ALTER TABLE contract_documents ADD COLUMN source_text TEXT;
      ALTER TABLE contract_documents ADD COLUMN source_pages_json TEXT;

      CREATE INDEX idx_contract_documents_hash ON contract_documents(content_hash);
    `,
  },
  {
    id: "0012_recurring_transfers",
    sql: `
      CREATE TABLE recurring_transfers (
        id TEXT PRIMARY KEY,
        from_account_id TEXT NOT NULL,
        to_account_id TEXT NOT NULL,
        amount_minor_units TEXT NOT NULL,
        currency TEXT NOT NULL,
        frequency TEXT NOT NULL,
        start_date TEXT NOT NULL,
        end_date TEXT,
        description TEXT
      );
    `,
  },
  {
    id: "0013_bank_import",
    sql: `
      CREATE TABLE bank_imports (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        bank TEXT NOT NULL,
        file_name TEXT NOT NULL,
        imported_at TEXT NOT NULL,
        external_account_ref TEXT,
        period_start TEXT,
        period_end TEXT,
        closing_balance_minor_units TEXT,
        currency TEXT NOT NULL,
        row_count INTEGER NOT NULL,
        new_row_count INTEGER NOT NULL,
        balance_check_ok INTEGER NOT NULL
      );

      CREATE TABLE bank_transactions (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        import_id TEXT NOT NULL,
        booking_date TEXT NOT NULL,
        value_date TEXT NOT NULL,
        description TEXT NOT NULL,
        amount_minor_units TEXT NOT NULL,
        currency TEXT NOT NULL,
        balance_after_minor_units TEXT,
        bank_category TEXT
      );

      CREATE INDEX idx_bank_transactions_account_date ON bank_transactions(account_id, booking_date);

      CREATE TABLE import_decisions (
        account_id TEXT NOT NULL,
        proposal_key TEXT NOT NULL,
        decision TEXT NOT NULL,
        decided_at TEXT NOT NULL,
        PRIMARY KEY (account_id, proposal_key)
      );
    `,
  },
  {
    id: "0014_import_decision_choice",
    sql: `
      ALTER TABLE import_decisions ADD COLUMN kind TEXT;
      ALTER TABLE import_decisions ADD COLUMN category TEXT;
    `,
  },
  {
    id: "0015_payslips",
    sql: `
      CREATE TABLE payslip_folder (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        path TEXT NOT NULL,
        last_scan_at TEXT
      );

      CREATE TABLE payslips (
        file_path TEXT PRIMARY KEY,
        file_size INTEGER NOT NULL,
        file_mtime_ms INTEGER NOT NULL,
        content_hash TEXT NOT NULL,
        status TEXT NOT NULL,
        error TEXT,
        layout TEXT,
        period TEXT,
        pay_date TEXT,
        employer TEXT,
        currency TEXT,
        gross_minor_units TEXT,
        deductions_minor_units TEXT,
        irs_minor_units TEXT,
        social_security_minor_units TEXT,
        pension_minor_units TEXT,
        meal_card_minor_units TEXT,
        net_total_minor_units TEXT,
        net_bank_minor_units TEXT,
        lines_json TEXT,
        scanned_at TEXT NOT NULL
      );

      CREATE INDEX idx_payslips_period ON payslips(period);
    `,
  },
  {
    id: "0016_payslip_storage",
    sql: `
      CREATE TABLE payslip_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        storage TEXT NOT NULL
      );

      CREATE TABLE payslip_files (
        content_hash TEXT PRIMARY KEY,
        bytes BLOB NOT NULL
      );
    `,
  },
  {
    id: "0017_payslip_exclusions",
    sql: `
      CREATE TABLE payslip_exclusions (
        content_hash TEXT PRIMARY KEY,
        excluded_at TEXT NOT NULL
      );
    `,
  },
  {
    // Yearly gross pay declared to Social Security, from its career statement. Only the
    // year rows are kept, never the holder's name or number.
    id: "0018_declared_career",
    sql: `
      CREATE TABLE declared_career_years (
        year INTEGER PRIMARY KEY,
        days REAL NOT NULL,
        gross_minor_units TEXT NOT NULL,
        currency TEXT NOT NULL,
        imported_at TEXT NOT NULL
      );
    `,
  },
  {
    // Per year from the IRS return: the holder's own Annex A income and withholdings, and
    // the household's settlement. No names or tax numbers are kept.
    id: "0019_tax_years",
    sql: `
      CREATE TABLE tax_years (
        year INTEGER PRIMARY KEY,
        gross_minor_units TEXT NOT NULL,
        withheld_minor_units TEXT NOT NULL,
        social_security_minor_units TEXT NOT NULL,
        household_result_minor_units TEXT,
        joint INTEGER,
        currency TEXT NOT NULL,
        imported_at TEXT NOT NULL
      );
    `,
  },
  {
    // Plan items the payslips page created (e.g. the yearly IRS settlement), so it
    // updates its own item and never one the user made for something else.
    id: "0020_payslip_plan_links",
    sql: `
      CREATE TABLE payslip_plan_links (
        role TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        item_id TEXT NOT NULL
      );
    `,
  },
  {
    // Things owned outside the bank accounts (home, apartment, car), for net worth.
    id: "0021_assets",
    sql: `
      CREATE TABLE assets (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        value_minor_units TEXT NOT NULL,
        currency TEXT NOT NULL,
        valued_at TEXT NOT NULL,
        annual_change_rate TEXT NOT NULL,
        acquired_on TEXT
      );
    `,
  },
  {
    // Small per-tenant preferences (e.g. how many months of outgoings the emergency fund is).
    id: "0022_preferences",
    sql: `
      CREATE TABLE preferences (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `,
  },
  {
    // Where a property is (map point and municipality), its area, and its last market estimate.
    id: "0023_asset_location",
    sql: `
      ALTER TABLE assets ADD COLUMN latitude REAL;
      ALTER TABLE assets ADD COLUMN longitude REAL;
      ALTER TABLE assets ADD COLUMN municipality TEXT;
      ALTER TABLE assets ADD COLUMN area_m2 REAL;
      ALTER TABLE assets ADD COLUMN estimate_json TEXT;
    `,
  },
  {
    // A home's typology ("T2", "V3"), for the price per m² of that typology.
    id: "0024_asset_typology",
    sql: `
      ALTER TABLE assets ADD COLUMN typology TEXT;
    `,
  },
  {
    // Assets no longer assume a yearly change: each keeps its last known value.
    id: "0025_assets_no_yearly_change",
    sql: `
      UPDATE assets SET annual_change_rate = '0';
    `,
  },
  {
    // The zone's price per m² kept on each asset (and where it came from), to recalculate its value.
    id: "0026_asset_price_per_m2",
    sql: `
      ALTER TABLE assets ADD COLUMN price_per_m2 REAL;
      ALTER TABLE assets ADD COLUMN price_source TEXT;
    `,
  },
  {
    // Money goals (liquidity, net worth, debt) with an optional target date.
    id: "0027_goals",
    sql: `
      CREATE TABLE goals (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        target_minor_units TEXT NOT NULL,
        currency TEXT NOT NULL,
        target_date TEXT,
        start_minor_units TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `,
  },
];
