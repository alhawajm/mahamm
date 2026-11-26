import { createTranslator } from "next-intl";
import { describe, expect, test, vi } from "vitest";
import ar from "../../messages/ar.json";
import en from "../../messages/en.json";
import type { Prisma } from "../../src/generated/prisma/client";
import {
  failureSummaryDataSchema,
  notificationFeedSchema,
} from "../../src/lib/notifications";
import { runFailureSummary } from "../../src/server/jobs/failure-summary";
import type { TaskDatabase } from "../../src/server/services/task-transaction";

describe("scheduler failure summary boundary", () => {
  test("requires the admin permission even if a delegate returns an ineligible recipient", async () => {
    const createMany = vi.fn();
    const transaction = {
      jobRun: {
        findMany: vi.fn().mockResolvedValue([{ job: "digest" }]),
        createMany,
      },
      user: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { id: "ineligible", role: "MEMBER", active: true },
          ]),
      },
    };
    const database = {
      $transaction: (
        work: (client: Prisma.TransactionClient) => Promise<unknown>,
      ) => work(transaction as unknown as Prisma.TransactionClient),
    } as unknown as TaskDatabase;
    await expect(
      runFailureSummary(database, {
        now: () => new Date("2026-10-28T07:00:00.000Z"),
      }),
    ).resolves.toEqual({
      date: "2026-10-27",
      failedRuns: 1,
      affectedJobs: 1,
      notified: 0,
    });
    expect(createMany).not.toHaveBeenCalled();
  });
  test.each([new Date(NaN), null as unknown as Date])(
    "rejects an invalid clock before database access %#",
    async (now) => {
      const transaction = vi.fn();
      const database = { $transaction: transaction } as unknown as TaskDatabase;
      await expect(
        runFailureSummary(database, { now: () => now }),
      ).rejects.toThrow(RangeError);
      expect(transaction).not.toHaveBeenCalled();
    },
  );

  test.each([
    { date: "2026-02-30", failedRuns: 2, affectedJobs: 1 },
    { date: "2026-10-27", failedRuns: 0, affectedJobs: 1 },
    { date: "2026-10-27", failedRuns: 1, affectedJobs: 0 },
    { date: "2026-10-27", failedRuns: 1.5, affectedJobs: 1 },
    {
      date: "2026-10-27",
      failedRuns: 1,
      affectedJobs: 1,
      title: "private diagnostic",
    },
  ])("rejects unsupported aggregate metadata %#", (input) => {
    expect(failureSummaryDataSchema.safeParse(input).success).toBe(false);
  });

  test("accepts a system summary without task or actor fields", () => {
    const summary = {
      id: "summary-fixture",
      createdAt: "2026-10-28T07:00:00.000Z",
      readAt: null,
      kind: "jobFailureSummary",
      href: "/settings/admin",
      date: "2026-10-27",
      failedRuns: 3,
      affectedJobs: 2,
    };
    expect(
      notificationFeedSchema.parse({
        unreadCount: 1,
        groups: { today: [summary], earlier: [] },
        nextCursor: null,
      }).groups.today,
    ).toEqual([summary]);
    expect(
      notificationFeedSchema.safeParse({
        unreadCount: 1,
        groups: {
          today: [{ ...summary, href: "/tasks/private" }],
          earlier: [],
        },
        nextCursor: null,
      }).success,
    ).toBe(false);
  });

  test.each(["en", "ar"] as const)(
    "formats the %s summary with explicit Western numbers",
    (locale) => {
      const t = createTranslator({
        locale,
        messages: (locale === "ar" ? ar : en).Notifications,
      });
      const text = t("jobFailureSummary", {
        date: "2026-10-27",
        runs: "3",
        jobs: "2",
      });
      expect(text).toContain("2026-10-27");
      expect(text).toContain("3");
      expect(text).toContain("2");
      expect(text).not.toMatch(/[\u0660-\u0669\u06f0-\u06f9]/u);
    },
  );
});
