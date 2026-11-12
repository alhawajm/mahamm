import { describe, expect, test, vi } from "vitest";
import { Prisma } from "../../src/generated/prisma/client";
import { fixedClock } from "../../src/lib/clock";
import {
  ProjectError,
  projectId,
  projectInstant,
  projectTransaction,
  type ProjectDatabase,
} from "../../src/server/services/project-transaction";

function database() {
  const run =
    vi.fn<
      (
        work: (transaction: Prisma.TransactionClient) => Promise<unknown>,
        options: unknown,
      ) => Promise<unknown>
    >();
  // Project services use only the interactive overload, never array transactions.
  return {
    run,
    db: { $transaction: run as unknown as ProjectDatabase["$transaction"] },
  };
}
function conflict(code: string) {
  return new Prisma.PrismaClientKnownRequestError("Internal database details", {
    code,
    clientVersion: "fixture",
  });
}
describe("project transaction boundary", () => {
  test("retries serialization conflicts with the complete work callback", async () => {
    const { run, db } = database();
    const work = vi.fn(async () => "fresh decision");
    run
      .mockRejectedValueOnce(conflict("P2034"))
      .mockRejectedValueOnce(conflict("P2034"))
      .mockImplementationOnce((callback) =>
        callback({} as Prisma.TransactionClient),
      );
    await expect(projectTransaction(db, work)).resolves.toBe("fresh decision");
    expect(run).toHaveBeenCalledTimes(3);
    expect(run).toHaveBeenLastCalledWith(work, {
      isolationLevel: "Serializable",
      timeout: 15_000,
    });
  });
  test.each(["P2034", "P2025", "P2002", "P2003"])(
    "exposes only a conflict code for %s",
    async (code) => {
      const { run, db } = database();
      run.mockRejectedValue(conflict(code));
      await expect(
        projectTransaction(db, async () => undefined),
      ).rejects.toMatchObject({ code: "CONFLICT", message: "CONFLICT" });
      expect(run).toHaveBeenCalledTimes(code === "P2034" ? 3 : 1);
    },
  );
  test.each([conflict("P9999"), new Error("Internal content")])(
    "redacts unexpected failures %#",
    async (error) => {
      const { run, db } = database();
      run.mockRejectedValue(error);
      await expect(
        projectTransaction(db, async () => undefined),
      ).rejects.toMatchObject({ code: "UNAVAILABLE", message: "UNAVAILABLE" });
    },
  );
  test("preserves a business rejection without retry", async () => {
    const { run, db } = database();
    const rejection = new ProjectError("FORBIDDEN");
    run.mockRejectedValue(rejection);
    await expect(projectTransaction(db, async () => undefined)).rejects.toBe(
      rejection,
    );
    expect(run).toHaveBeenCalledTimes(1);
  });
  test("uses the supplied clock and normalized identifier", () => {
    const now = new Date("2026-10-28T07:00:00.000Z");
    expect(projectInstant(fixedClock(now))).toEqual(now);
    expect(projectId(" project-id ")).toBe("project-id");
    expect(() => projectId(" ")).toThrow(ProjectError);
    expect(() => projectInstant({ now: () => new Date("invalid") })).toThrow(
      RangeError,
    );
  });
});
