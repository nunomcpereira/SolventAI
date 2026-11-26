import { Money } from "../money/money.js";
import { IsoDate } from "../dates/isoDate.js";
import {
  type ParsedPayslip,
  type PayslipLayout,
  type PayslipLine,
  type PayslipLineCategory,
  type PayslipLineKind,
  PayslipParseError,
} from "./payslip.js";

/**
 * Parses the text of a Portuguese payslip PDF. Input is the page text as rows of cells
 * (one row per printed line, cells left to right), which is what the PDF extractor gives.
 *
 * Every layout is read the same way: find the line items, classify each as an earning or
 * a deduction, sum them, and compare the result with the net the payslip prints. Layouts
 * only differ in how line items, the printed net, the meal card and the period look.
 */
export type PayslipRows = readonly (readonly string[])[];

const CURRENCY = "EUR";
const BOX_CHARS = /[│┌┐└┘├┤┬┴─┼]/g;
/** A cell that is exactly an amount: "1.234,56", "1 234,56", "1234,56", "-12,00", "12,00−". */
const MONEY_CELL = /^-?(?:\d{1,3}(?:[ .]\d{3})+|\d+),\d{2}[−-]?$/;

const MONTHS: Record<string, number> = {
  janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6,
  julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
  jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12,
};

function fold(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function cents(cell: string): bigint {
  const negative = /^-|[−-]$/.test(cell);
  const digits = cell.replace(/[^\d]/g, "");
  const value = BigInt(digits || "0");
  return negative ? -value : value;
}

function money(value: bigint): Money {
  return Money.fromMinorUnits(value, CURRENCY);
}

function isMoney(cell: string | undefined): cell is string {
  return cell !== undefined && MONEY_CELL.test(cell);
}

function lastMoney(cells: readonly string[]): bigint | undefined {
  for (let i = cells.length - 1; i >= 0; i--) if (isMoney(cells[i])) return cents(cells[i]!);
  return undefined;
}

function firstMoney(cells: readonly string[]): bigint | undefined {
  const cell = cells.find(isMoney);
  return cell === undefined ? undefined : cents(cell);
}

/** The first amount in the same row after a cell matching `label`, else in the next rows. */
function amountAfter(rows: PayslipRows, label: RegExp, lookahead = 0): bigint | undefined {
  for (let r = 0; r < rows.length; r++) {
    const cells = rows[r]!;
    const at = cells.findIndex((c) => label.test(c));
    if (at < 0) continue;
    const same = firstMoney(cells.slice(at + 1));
    if (same !== undefined) return same;
    for (let k = 1; k <= lookahead && r + k < rows.length; k++) {
      const next = lastMoney(rows[r + k]!);
      if (next !== undefined) return next;
    }
  }
  return undefined;
}

function categorize(kind: PayslipLineKind, label: string): PayslipLineCategory {
  const text = fold(label);
  if (kind === "deduction") {
    if (/pens/.test(text)) return "pension";
    if (/seg(uranca)?\.? ?social|social secur|\bss\b|tsu|taxa social|contrib\.?empregado/.test(text)) return "social_security";
    if (/irs|i\.r\.s|imposto|dedu(cao)? ?fiscal|ded\.imposto|sobretaxa|ret(encao)?\.? ?fonte/.test(text)) return "irs";
    return "other";
  }
  if (/aliment|refeic|meal|vales/.test(text)) return "meal";
  if (/ferias|natal|holiday|christmas/.test(text)) return "subsidy";
  if (/premio|bonus|gratifica/.test(text)) return "bonus";
  if (/vencimento|salary|salario base|ordenado/.test(text)) return "base";
  return "allowance";
}

function line(kind: PayslipLineKind, label: string, amount: bigint, code?: string): PayslipLine {
  return { ...(code ? { code } : {}), label, kind, category: categorize(kind, label), amount: money(amount) };
}

function isoFromDmy(value: string): IsoDate | undefined {
  const m = /^(\d{2})[./-](\d{2})[./-](\d{2}|\d{4})$/.exec(value.trim());
  if (!m) return undefined;
  const year = m[3]!.length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  try {
    return IsoDate.fromParts(year, Number(m[2]), Number(m[1]));
  } catch {
    return undefined;
  }
}

function dateAfter(rows: PayslipRows, label: RegExp, lookahead = 1): IsoDate | undefined {
  for (let r = 0; r < rows.length; r++) {
    const at = rows[r]!.findIndex((c) => label.test(c));
    if (at < 0) continue;
    for (let k = 0; k <= lookahead && r + k < rows.length; k++) {
      const cells = k === 0 ? rows[r]!.slice(at + 1) : rows[r + k]!;
      for (const c of cells) {
        const d = isoFromDmy(c);
        if (d) return d;
      }
    }
  }
  return undefined;
}

function period(year: number, month: number): string | undefined {
  if (!(year >= 1990 && year <= 2100 && month >= 1 && month <= 12)) return undefined;
  return `${year}-${String(month).padStart(2, "0")}`;
}

/** "Março 2018", "Março / 2022", "nov/2026": a month name followed by a year. */
function periodFromMonthName(text: string): string | undefined {
  const m = /\b(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)\b[\s|/]*((?:19|20)\d{2})\b/.exec(fold(text));
  return m ? period(Number(m[2]), MONTHS[m[1]!]!) : undefined;
}

interface LayoutResult {
  lines: PayslipLine[];
  printedNetTotal?: bigint;
  mealCard?: bigint;
  period?: string;
  payDate?: IsoDate;
  employer?: string;
}

/** PRIMAVERA BSS (original and duplicate side by side on each row). */
function primavera(rows: PayslipRows): LayoutResult {
  const lines: PayslipLine[] = [];
  for (const cells of rows) {
    const code = cells[0];
    if (!code || !/^[RD]\d{2,3}$/.test(code)) continue;
    const dup = cells.indexOf(code, 1);
    const own = dup > 0 ? cells.slice(0, dup) : cells;
    const amount = lastMoney(own);
    if (amount === undefined) continue;
    lines.push(line(code.startsWith("R") ? "earning" : "deduction", own[1] ?? code, amount, code));
  }
  const closing = dateAfter(rows, /^Data Fecho$/, 0);
  return {
    lines,
    ...optional("printedNetTotal", amountAfter(rows, /^Total Pago/)),
    mealCard: 0n,
    ...optional("period", closing ? period(closing.year, closing.month) : undefined),
    ...optional("payDate", closing),
    ...optional("employer", rows[0]?.[0]),
  };
}

/** SAP HR: "code | label | MM/YY | [qty] | amount". */
function sap(rows: PayslipRows): LayoutResult {
  const lines: PayslipLine[] = [];
  for (const cells of rows) {
    const at = cells.findIndex((c, i) => i >= 2 && /^\d{2}\/\d{2}$/.test(c));
    if (at < 0) continue;
    const amount = lastMoney(cells.slice(at + 1));
    if (amount === undefined) continue;
    const label = cells.slice(1, at).join(" ");
    const taxLike = categorize("deduction", label) !== "other" && !/^(sub|aj)/i.test(label);
    const kind: PayslipLineKind = taxLike || /desc|quota|penhora|seg\.? sa[uú]de|seguro|reg\.? adiantamento/i.test(label) ? "deduction" : "earning";
    lines.push(line(kind, label, amount, cells[0]));
  }
  const web = rows.flat().find((c) => /^www\./i.test(c));
  const periodRow = rows.find((cells) => cells.some((c) => /Per[ií]odo Processado/i.test(c)));
  return {
    lines,
    ...optional("printedNetTotal", amountAfter(rows, /^L[ií]quido Recibo( EUR)?$/)),
    mealCard: amountAfter(rows, /^Cart[ãa]o Refei[çc][ãa]o$/) ?? 0n,
    ...optional("period", periodRow ? periodFromMonthName(periodRow.join(" ")) : undefined),
    ...optional("payDate", dateAfter(rows, /^Data :?$/, 0)),
    ...optional("employer", web?.replace(/^www\./i, "")),
  };
}

/** Box-drawn layout: "| 5.00 | Vencimento Base | ... | 3.700,00". */
function boxed(rawRows: PayslipRows): LayoutResult {
  const rows = rawRows.map((cells) => cells.map((c) => c.replace(BOX_CHARS, "").trim()).filter((c) => c.length > 0)).filter((cells) => cells.length > 0);
  const lines: PayslipLine[] = [];
  for (const cells of rows) {
    const code = cells[0];
    if (!code || !/^\d{1,4}\.\d{2}$/.test(code) || isMoney(cells[1]) || !cells[1]) continue;
    // Informational rows (days of leave taken) print a count where amounts go.
    if (/^Dias\b/i.test(cells[1])) continue;
    const amount = lastMoney(cells);
    if (amount === undefined) continue;
    lines.push(line(Number(code) >= 800 ? "deduction" : "earning", cells[1], amount, code));
  }
  const employerRow = rows.findIndex((cells) => cells.includes("Empresa"));
  const monthRow = rows.find((cells) => cells.some((c) => /^Mensal\b|^Sub\.|^Subs[ií]dio/i.test(c)) && /(19|20)\d{2}/.test(cells.join(" ")));
  const meal = lines.filter((l) => l.kind === "earning" && l.category === "meal").reduce((sum, l) => sum + l.amount.minorUnits, 0n);
  return {
    lines,
    ...optional("printedNetTotal", amountAfter(rows, /^L[íi]quido$/, 1)),
    mealCard: meal,
    ...optional("period", monthRow ? periodFromMonthName(monthRow.join(" ")) : undefined),
    ...optional("payDate", dateAfter(rows, /^Dt\. pagto\.?$/, 0)),
    ...optional("employer", employerRow >= 0 ? rows.slice(employerRow + 1).find((c) => c.length > 0)?.[0] : undefined),
  };
}

/**
 * Two-column "earnings | deductions" layout (NOTA DE REMUNERAÇÕES E DEDUÇÕES). Two
 * generations: codes in their own cell ("R001 | Vencimento | ... | D001 | ..."), or an
 * older one where the earning code is fused with its label ("300 Vencimento Base").
 */
function twoColumn(rows: PayslipRows): LayoutResult {
  const lines: PayslipLine[] = [];
  const earningCode = /^[RF]\d{3}[A-Z]?$/;
  const fusedEarning = /^(\d{3})\s+(\D.*)$/;
  const deductionCode = /^D\d{3}[A-Z]?$|^\d{3}$/;
  let cardDeducted = false;
  for (const cells of rows) {
    const d = cells.findIndex((c, i) => deductionCode.test(c) && cells[i + 1] !== undefined && !isMoney(cells[i + 1]));
    const left = d >= 0 ? cells.slice(0, d) : cells;
    const fused = left[0] ? fusedEarning.exec(left[0]) : null;
    if (left[0] && (earningCode.test(left[0]) || fused)) {
      const amount = lastMoney(left);
      const label = fused ? fused[2]! : (left[1] ?? left[0]);
      if (amount !== undefined) lines.push(line("earning", label, amount, fused ? fused[1] : left[0]));
    }
    if (d >= 0) {
      const right = cells.slice(d);
      const amount = lastMoney(right);
      const label = right[1]!;
      // A deduction that only moves the meal-card amount off the bank payment.
      if (/cart[ãa]o refei[çc][ãa]o dedu/i.test(label)) {
        cardDeducted = true;
        continue;
      }
      if (amount !== undefined) lines.push(line("deduction", label, amount, right[0]));
    }
  }
  const twoEur = rows.find((cells) => cells.filter((c) => c === "EUR").length >= 2);
  const printed = twoEur ? lastMoney(twoEur) : amountAfter(rows, /^(Total|L[íi]quido) a Pagar$/, 2);
  const meal =
    amountAfter(rows, /depositados em cart[ãa]o/i) ??
    lines.filter((l) => l.kind === "earning" && l.category === "meal" && /cart/i.test(l.label)).reduce((sum, l) => sum + l.amount.minorUnits, 0n);
  const periodCell = rows.flat().find((c) => periodFromMonthName(c) !== undefined && /\//.test(c));
  return {
    lines,
    ...optional("printedNetTotal", printed === undefined ? undefined : printed + (cardDeducted ? meal : 0n)),
    mealCard: meal,
    ...optional("period", periodCell ? periodFromMonthName(periodCell) : undefined),
    ...optional("payDate", dateAfter(rows, /^Data Pagamento$/, 2)),
    ...optional("employer", rows[0]?.[0]),
  };
}

/** SENDYS: "1000 | label | YYYY MM | [qty] | [unit] | amount". Codes below 4000 are earnings. */
function sendys(rows: PayslipRows): LayoutResult {
  const lines: PayslipLine[] = [];
  let periodKey: string | undefined;
  for (const cells of rows) {
    const code = cells[0];
    const month = cells[2];
    if (!code || !/^\d{4}$/.test(code) || !month || !/^(19|20)\d{2} \d{2}$/.test(month)) continue;
    periodKey ??= period(Number(month.slice(0, 4)), Number(month.slice(5)));
    const amount = lastMoney(cells.slice(3));
    if (amount === undefined) continue;
    const label = cells[1] ?? code;
    // The meal-card transfer only moves money from the bank payment to the card.
    if (/meal card transfer|transf\.? sr cart/i.test(label)) continue;
    lines.push(line(Number(code) < 4000 ? "earning" : "deduction", label, amount, code));
  }
  const bank = amountAfter(rows, /^L[íi]quido a receber$/);
  const card = amountAfter(rows, /cart[ãa]o de refei[çc][ãa]o/i) ?? 0n;
  return {
    lines,
    ...optional("printedNetTotal", bank === undefined ? undefined : bank + card),
    mealCard: card,
    ...optional("period", periodKey ?? periodFromMonthName(rows.flat().join(" "))),
    ...optional("payDate", dateAfter(rows, /Data de Pagamento/i, 1)),
    ...optional("employer", rows[0]?.[0]),
  };
}

function optional<K extends string, V>(key: K, value: V | undefined): { [P in K]?: V } {
  return (value === undefined ? {} : { [key]: value }) as { [P in K]?: V };
}

export function detectPayslipLayout(rows: PayslipRows): PayslipLayout | undefined {
  const text = rows.map((cells) => cells.join(" ")).join("\n");
  if (/L[ií]quido Recibo|L[íi]quido a Transferir/i.test(text)) return "sap";
  if (/NOTA DE REMUNERA|Total a Pagar/i.test(text)) return "two_column";
  if (/PRIMAVERA|Total Pago \( ?EUR/i.test(text)) return "primavera";
  if (/SENDYS|L[íi]quido a receber/i.test(text)) return "sendys";
  if (/Total dedu[çc][õo]es|Total rendimentos/i.test(text)) return "boxed";
  return undefined;
}

const LAYOUTS: Record<PayslipLayout, (rows: PayslipRows) => LayoutResult> = { primavera, sap, boxed, two_column: twoColumn, sendys };

export function parsePayslip(rows: PayslipRows): ParsedPayslip {
  const layout = detectPayslipLayout(rows);
  if (!layout) throw new PayslipParseError("unknown_layout", "Payslip layout not recognised");
  const result = LAYOUTS[layout](rows);
  if (result.lines.length === 0) throw new PayslipParseError("no_lines", "No line items found");

  const sum = (pick: (l: PayslipLine) => boolean) => result.lines.filter(pick).reduce((s, l) => s + l.amount.minorUnits, 0n);
  const gross = sum((l) => l.kind === "earning");
  const deductions = sum((l) => l.kind === "deduction");
  const netTotal = gross - deductions;
  const mealCard = result.mealCard ?? 0n;
  const ok = result.printedNetTotal !== undefined && result.printedNetTotal === netTotal;

  return {
    layout,
    ...optional("period", result.period),
    ...optional("payDate", result.payDate),
    ...optional("employer", result.employer),
    currency: CURRENCY,
    gross: money(gross),
    deductions: money(deductions),
    irs: money(sum((l) => l.category === "irs")),
    socialSecurity: money(sum((l) => l.category === "social_security")),
    pension: money(sum((l) => l.category === "pension")),
    mealCard: money(mealCard),
    netTotal: money(netTotal),
    netBank: money(netTotal - mealCard),
    lines: result.lines,
    check: { ...optional("printedNetTotal", result.printedNetTotal === undefined ? undefined : money(result.printedNetTotal)), ok },
  };
}
