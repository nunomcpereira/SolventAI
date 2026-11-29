import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env["SOLVENT_DB_PATH"] = ":memory:";
});
vi.mock("server-only", () => ({}));
vi.mock("./seed.js", () => ({ ensureSeeded: async () => {} }));

import { getDb } from "./db.js";
import { createGoal, deleteGoal, listGoals, GoalInputError } from "./goalsService.js";
import { createSqliteAccountRepository } from "../db/repositories/index.js";
import { parseAccount } from "../../domain/accounts/account.js";

describe("goalsService", () => {
  it("sets a goal from today's figure, tracks it, and deletes it", async () => {
    const db = await getDb();
    await createSqliteAccountRepository(db).save(
      parseAccount({
        id: "main",
        name: "Main",
        type: "checking",
        currency: "EUR",
        initialBalance: { minorUnits: "1000000", currency: "EUR" },
        minimumReserve: { minorUnits: "0", currency: "EUR" },
        active: true,
        isDefault: true,
      }),
    );
    const goal = await createGoal({ name: "Emergency fund", kind: "liquidity", target: "20 000", targetDate: "2030-01-01" });
    expect(goal.start.toDecimalString()).toBe("10000.00");
    const [listed] = await listGoals();
    expect(listed).toMatchObject({ name: "Emergency fund", kind: "liquidity", targetDate: "2030-01-01" });
    expect(listed!.current.toDecimalString()).toBe("10000.00");
    expect(listed!.progress).toMatchObject({ reached: false, remaining: 10000, progress: 0 });
    // No imported movements: no savings pace, so no expected month, and off track for the date.
    expect(listed!.progress.monthsToGo).toBeUndefined();
    expect(listed!.progress.onTrack).toBe(false);
    await deleteGoal(goal.id);
    expect(await listGoals()).toEqual([]);
  });

  it("rejects bad input", async () => {
    await expect(createGoal({ name: " ", kind: "liquidity", target: "1" })).rejects.toMatchObject({ code: "name" });
    await expect(createGoal({ name: "x", kind: "lottery", target: "1" })).rejects.toMatchObject({ code: "kind" });
    await expect(createGoal({ name: "x", kind: "debt", target: "-5" })).rejects.toBeInstanceOf(GoalInputError);
    await expect(createGoal({ name: "x", kind: "debt", target: "5", targetDate: "nope" })).rejects.toMatchObject({ code: "date" });
  });
});
