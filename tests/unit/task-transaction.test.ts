import { describe, expect, test, vi } from "vitest";
import { Prisma } from "../../src/generated/prisma/client";
import { fixedClock } from "../../src/lib/clock";
import {
  TaskError,
  taskInstant,
  taskTransaction,
  type TaskDatabase,
} from "../../src/server/services/task-transaction";

const conflict = (code = "P2034") =>
  new Prisma.PrismaClientKnownRequestError(
    "Database diagnostic containing confidential content",
    { code, clientVersion: "fixture" },
  );
function fixture(outcomes: (Error | "ok")[]) {
  const transaction = vi.fn(
    async (work: (tx: Prisma.TransactionClient) => Promise<string>) => {
      const result = outcomes.shift();
      // Simulate a fresh transaction callback on each database retry.
      await work({} as Prisma.TransactionClient);
      if (result instanceof Error) throw result;
      return "saved";
    },
  );
  return {
    database: { $transaction: transaction } as unknown as TaskDatabase,
    transaction,
  };
}

describe("task transaction failure safety", () => {
  test("retries the whole callback after serialization conflict", async () => {
    const { database, transaction } = fixture([conflict(), "ok"]);
    const work = vi.fn(async () => "saved");
    await expect(taskTransaction(database, work)).resolves.toBe("saved");
    expect(work).toHaveBeenCalledTimes(2);
    expect(transaction).toHaveBeenCalledWith(work, {
      isolationLevel: "Serializable",
      timeout: 15_000,
    });
  });
  test("bounds repeated contention and exposes only CONFLICT", async () => {
    const { database, transaction } = fixture([
      conflict(),
      conflict(),
      conflict(),
      "ok",
    ]);
    await expect(
      taskTransaction(database, async () => "saved"),
    ).rejects.toEqual(new TaskError("CONFLICT"));
    expect(transaction).toHaveBeenCalledTimes(3);
  });
  test.each(["P2002", "P2003", "P2025"])(
    "maps %s to safe conflict without retry",
    async (code) => {
      const { database, transaction } = fixture([conflict(code), "ok"]);
      await expect(
        taskTransaction(database, async () => "saved"),
      ).rejects.toEqual(new TaskError("CONFLICT"));
      expect(transaction).toHaveBeenCalledTimes(1);
    },
  );
  test.each([new Error("private diagnostic"), conflict("P1001")])(
    "hides unexpected database diagnostics %#",
    async (error) => {
      const { database } = fixture([error]);
      await expect(
        taskTransaction(database, async () => "saved"),
      ).rejects.toEqual(new TaskError("UNAVAILABLE"));
    },
  );
  test.each([
    "INVALID_INPUT",
    "UNAUTHENTICATED",
    "FORBIDDEN",
    "NOT_FOUND",
  ] as const)("preserves domain failure %s without retry", async (code) => {
    const error = new TaskError(code);
    const { database, transaction } = fixture([error, "ok"]);
    await expect(taskTransaction(database, async () => "saved")).rejects.toBe(
      error,
    );
    expect(transaction).toHaveBeenCalledTimes(1);
  });
  test("takes an explicit clock and rejects invalid instants", () => {
    const now = new Date("2026-10-28T07:00:00.000Z");
    expect(taskInstant(fixedClock(now))).toEqual(now);
    expect(() => taskInstant({ now: () => new Date("invalid") })).toThrow(
      RangeError,
    );
  });
});
