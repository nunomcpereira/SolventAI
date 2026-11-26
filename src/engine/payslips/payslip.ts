import { type Money } from "../money/money.js";
import { type IsoDate } from "../dates/isoDate.js";

/**
 * One payslip (recibo de vencimento), normalised across payroll software layouts.
 *
 * Normalised figures (all positive):
 * - `gross`: everything paid (abonos), meal card included.
 * - `deductions`: everything withheld (descontos), not counting the bookkeeping line some
 *   layouts use to move the meal-card amount off the bank transfer.
 * - `netTotal = gross - deductions`: what the employee receives, card and bank together.
 * - `mealCard`: the part paid onto a meal card; `netBank = netTotal - mealCard`.
 */
export type PayslipLayout = "primavera" | "sap" | "boxed" | "two_column" | "sendys";

export type PayslipLineKind = "earning" | "deduction";

export type PayslipLineCategory =
  | "base"
  | "meal"
  | "subsidy"
  | "bonus"
  | "allowance"
  | "irs"
  | "social_security"
  | "pension"
  | "other";

export interface PayslipLine {
  code?: string;
  label: string;
  kind: PayslipLineKind;
  category: PayslipLineCategory;
  amount: Money;
}

export interface ParsedPayslip {
  layout: PayslipLayout;
  /** "YYYY-MM": the month the payslip pays for. */
  period?: string;
  payDate?: IsoDate;
  employer?: string;
  currency: string;
  gross: Money;
  deductions: Money;
  irs: Money;
  socialSecurity: Money;
  pension: Money;
  mealCard: Money;
  netTotal: Money;
  netBank: Money;
  lines: PayslipLine[];
  /** The net the payslip itself prints, and whether the line items add up to it. */
  check: { printedNetTotal?: Money; ok: boolean };
}

export type PayslipParseErrorCode = "unknown_layout" | "no_lines";

export class PayslipParseError extends Error {
  constructor(
    public readonly code: PayslipParseErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "PayslipParseError";
  }
}
