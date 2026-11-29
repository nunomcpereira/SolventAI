import { Money } from "../money/money.js";
import { IsoDate } from "../dates/isoDate.js";
import { type ParsedStatement, type StatementRow, StatementParseError, checkRunningBalance } from "./statement.js";

/**
 * Revolut account statement CSV export:
 *
 *   Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance
 *   CARD_PAYMENT,Current,2026-10-01 12:34:56,2026-10-02 08:00:00,Supermarket,-23.45,0.00,EUR,COMPLETED,1234.56
 *   TOPUP,Current,2026-10-03 09:00:00,2026-10-03 09:00:01,Top-Up by *1234,200.00,0.00,EUR,COMPLETED,1434.56
 *
 * `,`-separated (quoted when a field has a comma), "." decimals, ISO date-times, oldest
 * first. Only completed movements of the main ("Current") account count — pending,
 * reverted and declined ones never moved money, and savings vaults are the same money
 * set aside. The fee is charged on top of the amount. A file can mix currencies; the
 * statement is in the one most movements use, the others are left out.
 */
const HEADER = ["type", "product", "started date", "completed date", "description", "amount", "fee", "currency", "state", "balance"];

/** Splits one CSV line, honouring double-quoted fields ("" is a literal quote). */
function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      cells.push(cell);
      cell = "";
    } else cell += ch;
  }
  cells.push(cell);
  return cells.map((c) => c.trim());
}

function headerOf(text: string): string[] | undefined {
  const first = text.split(/\r?\n/).find((l) => l.trim() !== "");
  return first ? splitCsvLine(first).map((c) => c.toLowerCase()) : undefined;
}

export function isRevolutStatement(text: string): boolean {
  const header = headerOf(text);
  return header !== undefined && HEADER.every((h) => header.includes(h));
}

function parseDate(value: string): IsoDate | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  return m ? IsoDate.fromParts(Number(m[1]), Number(m[2]), Number(m[3])) : undefined;
}

function parseAmount(value: string, currency: string): Money | undefined {
  const v = value.trim();
  if (v === "") return undefined;
  if (!/^-?\d+(\.\d+)?$/.test(v)) throw new StatementParseError("bad_row", `Not a Revolut amount: "${value}"`);
  return Money.fromDecimalString(v, currency);
}

export function parseRevolutStatement(text: string): ParsedStatement {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  const header = headerOf(text);
  if (!header || !HEADER.every((h) => header.includes(h))) throw new StatementParseError("unknown_format", "Not a Revolut statement");
  const col = (name: string) => header.indexOf(name);
  const [iType, iProduct, iStarted, iCompleted, iDesc, iAmount, iFee, iCurrency, iState, iBalance] = HEADER.map(col) as [
    number, number, number, number, number, number, number, number, number, number,
  ];

  const raw = lines.slice(1).map(splitCsvLine);
  const usable = raw.filter((c) => (c[iState] ?? "").toUpperCase() === "COMPLETED" && (c[iProduct] ?? "").toLowerCase() === "current");
  const counts = new Map<string, number>();
  for (const c of usable) counts.set(c[iCurrency] ?? "", (counts.get(c[iCurrency] ?? "") ?? 0) + 1);
  const currency = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!currency || !/^[A-Z]{3}$/.test(currency)) throw new StatementParseError("no_rows", "No completed movements in the statement");

  const rows: StatementRow[] = [];
  for (const c of usable) {
    if (c[iCurrency] !== currency) continue;
    const completed = parseDate(c[iCompleted] ?? "");
    const started = parseDate(c[iStarted] ?? "") ?? completed;
    const amount = parseAmount(c[iAmount] ?? "", currency);
    if (!completed || !started || !amount) throw new StatementParseError("bad_row", `Unreadable Revolut row: ${c.join(",")}`);
    const fee = parseAmount(c[iFee] ?? "", currency);
    const balance = parseAmount(c[iBalance] ?? "", currency);
    const net = fee ? amount.sub(fee) : amount;
    if (net.isZero()) continue;
    rows.push({
      bookingDate: completed,
      valueDate: started,
      description: (c[iDesc] ?? "").replace(/\s+/g, " ").trim(),
      amount: net,
      ...(balance ? { balanceAfter: balance } : {}),
      ...(c[iType] ? { bankCategory: c[iType]! } : {}),
    });
  }
  if (rows.length === 0) throw new StatementParseError("no_rows", "No completed movements in the statement");
  // Oldest first by completion; the export is already in that order, so a stable sort keeps same-day rows as they were.
  rows.sort((a, b) => a.bookingDate.compare(b.bookingDate));
  const last = rows[rows.length - 1]!;
  return {
    bank: "revolut",
    // The file has no account number: a fixed reference per currency links later files to the same account.
    externalAccountRef: `revolut:${currency}`,
    accountLabel: "Revolut",
    currency,
    periodStart: rows[0]!.bookingDate,
    periodEnd: last.bookingDate,
    ...(last.balanceAfter ? { closingBalance: last.balanceAfter } : {}),
    rows,
    balanceCheck: checkRunningBalance(rows),
  };
}
