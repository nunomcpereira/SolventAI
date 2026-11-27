import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { loanAnnualRateForPeriod } from "./loanService.js";
import { Decimal } from "../../engine/money/decimal.js";
import { type Loan } from "../../domain/loans/loan.js";

const loan = {
  rate: { type: "variable", index: "EURIBOR_6M", currentIndexRate: Decimal.fromString("0.02"), spread: Decimal.fromString("0.01") },
} as unknown as Loan;

describe("loanAnnualRateForPeriod", () => {
  it("applies each rate change from its own period until the next one", () => {
    const rate = loanAnnualRateForPeriod(loan, [
      { index: "EURIBOR_6M", fromPeriod: 30, newAnnualValue: Decimal.fromString("0.05") },
      { index: "EURIBOR_6M", fromPeriod: 10, newAnnualValue: Decimal.fromString("0.08") },
    ]);
    expect(rate(9).toString()).toBe("0.03");
    expect(rate(10).toString()).toBe("0.09");
    expect(rate(29).toString()).toBe("0.09");
    expect(rate(30).toString()).toBe("0.06");
  });

  it("ignores a change on another index", () => {
    const rate = loanAnnualRateForPeriod(loan, { index: "EURIBOR_3M", fromPeriod: 1, newAnnualValue: Decimal.fromString("0.05") });
    expect(rate(5).toString()).toBe("0.03");
  });
});
