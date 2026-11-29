import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isRevolutStatement, parseRevolutStatement } from "./revolutCsv.js";
import { parseStatement } from "./parseStatement.js";
import { isCgdStatement } from "./cgdCsv.js";

const sample = readFileSync(join(process.cwd(), "fixtures/bank/revolut-sample.csv"), "utf8");

describe("Revolut statement", () => {
  it("is recognised by its header, and not mistaken for CGD", () => {
    expect(isRevolutStatement(sample)).toBe(true);
    expect(isCgdStatement(sample)).toBe(false);
    expect(parseStatement(sample).bank).toBe("revolut");
  });

  it("keeps completed movements of the main account in its main currency, net of fees", () => {
    const s = parseRevolutStatement(sample);
    expect(s).toMatchObject({ bank: "revolut", currency: "EUR", externalAccountRef: "revolut:EUR", accountLabel: "Revolut" });
    expect(s.rows.map((r) => [r.bookingDate.toString(), r.description, r.amount.toDecimalString(), r.bankCategory])).toEqual([
      ["2026-01-02", "Top-Up by *0000", "300.00", "TOPUP"],
      ["2026-01-06", "Café Exemplo, Lda", "-4.50", "CARD_PAYMENT"],
      ["2026-01-15", "Cash at Example ATM", "-41.00", "ATM"],
      ["2026-02-03", "Supermercado Exemplo", "-60.25", "CARD_PAYMENT"],
    ]);
    expect(s.periodStart?.toString()).toBe("2026-01-02");
    expect(s.periodEnd?.toString()).toBe("2026-02-03");
    expect(s.closingBalance?.toDecimalString()).toBe("194.25");
    expect(s.balanceCheck).toEqual({ checked: 3, mismatches: 0 });
  });

  it("rejects a file with nothing completed", () => {
    const header = sample.split("\n")[0];
    expect(() => parseRevolutStatement(`${header}\nCARD_PAYMENT,Current,2026-01-07 19:00:00,,Shop,-10.00,0.00,EUR,PENDING,\n`)).toThrow();
  });
});
