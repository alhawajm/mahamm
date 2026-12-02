import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "vitest";
import type { Prisma } from "../../src/generated/prisma/client";
import { fixedClock } from "../../src/lib/clock";
import {
  failureSummaryNotificationKeyPrefix,
  notificationFeedSchema,
} from "../../src/lib/notifications";
import {
  failureSummaryJob,
  runFailureSummary,
} from "../../src/server/jobs/failure-summary";
import {
  getNotifications,
  getUnreadNotifications,
  markNotificationsRead,
} from "../../src/server/services/notifications";
import {
  clock,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("failure-summary");
const { database, prefix } = fixtures;
const previousDay = "2026-10-27";
const start = new Date("2026-10-26T21:00:00.000Z");
const end = new Date("2026-10-27T21:00:00.000Z");
const fixtureRows = { id: { startsWith: prefix } };
const summaries = {
  runKey: { startsWith: `${failureSummaryNotificationKeyPrefix}${prefix}` },
};
let actors: TaskActors;
let sequence = 0;

// Exercise real transactions while restricting scheduler reads to owned fixtures.
function scope(
  transaction: Prisma.TransactionClient,
): Prisma.TransactionClient {
  return new Proxy(transaction, {
    get(target, property, receiver) {
      if (property === "jobRun") {
        return new Proxy(target.jobRun, {
          get(delegate, operation, delegateReceiver) {
            if (operation === "findMany") {
              return (args: Prisma.JobRunFindManyArgs) =>
                delegate.findMany({
                  ...args,
                  where: { AND: [args.where ?? {}, fixtureRows] },
                });
            }
            return Reflect.get(delegate, operation, delegateReceiver);
          },
        });
      }
      if (property === "user") {
        return new Proxy(target.user, {
          get(delegate, operation, delegateReceiver) {
            if (operation === "findMany") {
              return (args: Prisma.UserFindManyArgs) =>
                delegate.findMany({
                  ...args,
                  where: { AND: [args.where ?? {}, fixtureRows] },
                });
            }
            return Reflect.get(delegate, operation, delegateReceiver);
          },
        });
      }
      return Reflect.get(target, property, receiver);
    },
  });
}
const schedulerDatabase = fixtures.wrappedTransactions(scope);

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(async () => {
  await database.jobRun.deleteMany({ where: { OR: [fixtureRows, summaries] } });
  await fixtures.cleanup();
});
afterAll(fixtures.dispose);

function occurrence(data: Partial<Prisma.JobRunCreateInput> = {}) {
  const id = `${prefix}-run-${sequence++}`;
  return database.jobRun.create({
    data: {
      id,
      job: "inbox",
      runKey: id,
      startedAt: start,
      finishedAt: start,
      ok: false,
      details: {
        error: "private fixture diagnostic must stay in the job table",
      },
      ...data,
    },
  });
}

describe("previous-calendar-day scheduler failure summary", () => {
  test("counts failed and recovered occurrences at the Bahrain day boundaries without diagnostic content", async () => {
    await Promise.all([
      occurrence({ finishedAt: new Date(start.getTime() - 1) }),
      occurrence(),
      occurrence({ job: "stale", finishedAt: new Date(end.getTime() - 1) }),
      occurrence({ finishedAt: end }),
      occurrence({ finishedAt: null }),
      occurrence({ ok: null, finishedAt: null }),
      occurrence({ job: "deliverHeldPush", ok: null, finishedAt: null }),
      occurrence({ ok: true }),
      occurrence({
        job: "digest",
        ok: true,
        finishedAt: instant,
        details: { recoveredFromFailure: true },
      }),
      occurrence({
        job: "digest",
        ok: true,
        details: { recoveredFromFailure: "true" },
      }),
      occurrence({
        job: "digest",
        ok: true,
        startedAt: new Date(start.getTime() - 1),
        details: { recoveredFromFailure: true },
      }),
      occurrence({ ok: true, details: { recoveredFromFailure: true } }),
      occurrence({
        job: "cleanup",
        ok: true,
        details: { recoveredFromFailure: true },
      }),
      occurrence({
        job: "recurrence",
        runKey: `${prefix}:recur:${previousDay}`,
        ok: true,
        finishedAt: instant,
        details: { recoveredFromFailure: true, error: "private fixture" },
      }),
      occurrence({ job: failureSummaryJob }),
    ]);
    expect(await runFailureSummary(schedulerDatabase, clock)).toEqual({
      date: previousDay,
      failedRuns: 7,
      affectedJobs: 5,
      notified: 1,
    });
    const notices = await database.notification.findMany({
      where: { userId: actors.admin.id },
    });
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      type: "JOB_FAILURE_SUMMARY",
      taskId: null,
      actorId: null,
      projectId: null,
      data: { date: previousDay, failedRuns: 7, affectedJobs: 5 },
    });
    expect(JSON.stringify(notices)).not.toContain("private fixture");
    expect(JSON.stringify(notices)).not.toContain("inbox");
  });

  test("overlapping and repeated ticks create one atomic notification and successful run per admin and day", async () => {
    await occurrence();
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        runFailureSummary(schedulerDatabase, clock),
      ),
    );
    expect(results.reduce((count, result) => count + result.notified, 0)).toBe(
      1,
    );
    const notice = await database.notification.findFirstOrThrow({
      where: { userId: actors.admin.id },
    });
    const original = await database.jobRun.findUniqueOrThrow({
      where: { runKey: notice.dedupeKey },
    });
    expect(original).toMatchObject({
      job: failureSummaryJob,
      ok: true,
      startedAt: instant,
      finishedAt: instant,
    });
    expect((await runFailureSummary(schedulerDatabase, clock)).notified).toBe(
      0,
    );
    expect(
      await database.jobRun.findUniqueOrThrow({
        where: { runKey: notice.dedupeKey },
      }),
    ).toEqual(original);
    expect(
      await database.notification.count({ where: { userId: actors.admin.id } }),
    ).toBe(1);
  });

  test("rolls back the claim after a notification failure so a later tick can retry", async () => {
    await occurrence();
    const fault = fixtures.wrappedTransactions((transaction) => {
      const scoped = scope(transaction);
      return new Proxy(scoped, {
        get(target, property, receiver) {
          if (property === "notification")
            return new Proxy(target.notification, {
              get(delegate, operation, delegateReceiver) {
                if (operation === "createMany")
                  return () => {
                    throw new Error("Synthetic notification failure");
                  };
                return Reflect.get(delegate, operation, delegateReceiver);
              },
            });
          return Reflect.get(target, property, receiver);
        },
      });
    });
    await expect(runFailureSummary(fault, clock)).rejects.toMatchObject({
      code: "UNAVAILABLE",
    });
    expect(await database.jobRun.count({ where: summaries })).toBe(0);
    expect(
      await database.notification.count({ where: { userId: actors.admin.id } }),
    ).toBe(0);
    expect((await runFailureSummary(schedulerDatabase, clock)).notified).toBe(
      1,
    );
  });

  test("does not send an empty summary or a summary to inactive or non-admin accounts", async () => {
    expect(await runFailureSummary(schedulerDatabase, clock)).toEqual({
      date: previousDay,
      failedRuns: 0,
      affectedJobs: 0,
      notified: 0,
    });
    await occurrence();
    await database.user.update({
      where: { id: actors.admin.id },
      data: { active: false },
    });
    expect((await runFailureSummary(schedulerDatabase, clock)).notified).toBe(
      0,
    );
    expect(await database.jobRun.count({ where: summaries })).toBe(0);
    await database.user.update({
      where: { id: actors.admin.id },
      data: { active: true, role: "MEMBER" },
    });
    expect((await runFailureSummary(schedulerDatabase, clock)).notified).toBe(
      0,
    );
    await database.user.update({
      where: { id: actors.admin.id },
      data: { role: "ADMIN" },
    });
    expect((await runFailureSummary(schedulerDatabase, clock)).notified).toBe(
      1,
    );
  });

  test("uses calendar days rather than skipping Friday or Saturday", async () => {
    await occurrence({
      startedAt: new Date("2026-10-29T20:30:00.000Z"),
      finishedAt: new Date("2026-10-29T20:59:59.999Z"),
    });
    expect(
      await runFailureSummary(
        schedulerDatabase,
        fixedClock(new Date("2026-10-29T21:00:00.000Z")),
      ),
    ).toEqual({
      date: "2026-10-29",
      failedRuns: 1,
      affectedJobs: 1,
      notified: 1,
    });
  });

  test("feed, badge and read actions require the current recipient to remain an active admin", async () => {
    await occurrence();
    await runFailureSummary(schedulerDatabase, clock);
    const feed = notificationFeedSchema.parse(
      await getNotifications(database, actors.admin, clock),
    );
    expect(feed.unreadCount).toBe(1);
    const item = feed.groups.today[0];
    expect(item).toMatchObject({
      kind: "jobFailureSummary",
      href: "/settings/admin",
      date: previousDay,
      failedRuns: 1,
      affectedJobs: 1,
    });
    await expect(
      markNotificationsRead(database, actors.admin, { id: item.id }, clock),
    ).resolves.toEqual({ unreadCount: 0 });
    await database.notification.update({
      where: { id: item.id },
      data: { readAt: null },
    });
    await database.user.update({
      where: { id: actors.admin.id },
      data: { role: "MEMBER" },
    });
    expect(
      (await getNotifications(database, actors.admin, clock)).groups.today,
    ).toEqual([]);
    await expect(
      getUnreadNotifications(database, actors.admin),
    ).resolves.toEqual({ unreadCount: 0 });
    await markNotificationsRead(database, actors.admin, { all: true }, clock);
    expect(
      (
        await database.notification.findUniqueOrThrow({
          where: { id: item.id },
        })
      ).readAt,
    ).toBeNull();
    await database.user.update({
      where: { id: actors.admin.id },
      data: { role: "ADMIN" },
    });
    await expect(
      markNotificationsRead(database, actors.admin, { all: true }, clock),
    ).resolves.toEqual({ unreadCount: 0 });
    await expect(
      getUnreadNotifications(database, actors.owner),
    ).resolves.toEqual({ unreadCount: 0 });
  });
});
