import { describe, expect, it } from "vitest";
import { updateReminders } from "./updateReminders.js";

describe("updateReminders", () => {
  it("asks for last year's IRS from July on", () => {
    expect(updateReminders("2027-06-30", 2025)).toEqual({});
    expect(updateReminders("2027-07-01", 2025)).toEqual({ tax: 2026 });
    expect(updateReminders("2027-07-01", 2026)).toEqual({});
  });

  it("asks for a newer Social Security statement from March on", () => {
    expect(updateReminders("2027-02-28", undefined, 2025)).toEqual({});
    expect(updateReminders("2027-03-01", undefined, 2025)).toEqual({ socialSecurity: 2026 });
  });

  it("says nothing for data never imported", () => {
    expect(updateReminders("2030-12-01")).toEqual({});
  });
});
