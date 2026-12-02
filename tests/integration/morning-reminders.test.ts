import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "vitest";
import type { Prisma, Task } from "../../src/generated/prisma/client";
import { fixedClock } from "../../src/lib/clock";
import {
  calendarDateToStorage,
  deadlineInstant,
  isWorkingDay,
} from "../../src/lib/time";
import { runMorningReminder } from "../../src/server/jobs/morning-reminders";
import type { BusinessDay } from "../../src/server/jobs/schedule";
import {
  getAdminThresholds,
  saveAdminThresholds,
} from "../../src/server/services/admin-thresholds";
import type { TaskDatabase } from "../../src/server/services/task-transaction";
import { taskFixtures, type TaskActors } from "../helpers/task-fixtures";

const fixtures = taskFixtures("morning-reminders");
const { database, prefix } = fixtures;
const today = "2026-10-28";
const fixtureIds = { startsWith: prefix };
const jobs = ["overdue", "inbox", "review"] as const;
type Job = (typeof jobs)[number];
const testDates = [
  today,
  "2026-10-29",
  "2026-10-30",
  "2026-10-31",
  "2026-11-01",
];
const runKeys = testDates.flatMap((date) => [
  `overdue:${date}`,
  `inbox:${date}`,
  `reviewwait:${date}`,
]);
const holidays = new Set<string>();
const taskIds = new Set<string>();
let actors: TaskActors;
let ownsRuns = false;

// Preserve all real predicates and canonical JobRun keys, while limiting global
// candidate/directory/calendar reads to the UUID-owned fixture records.
function scope(
  transaction: Prisma.TransactionClient,
): Prisma.TransactionClient {
  return new Proxy(transaction, {
    get(target, property, receiver) {
      if (property === "task")
        return new Proxy(target.task, {
          get(delegate, operation, delegateReceiver) {
            if (operation === "findMany")
              return (args: Prisma.TaskFindManyArgs) =>
                delegate.findMany({
                  ...args,
                  where: { AND: [args.where ?? {}, { id: fixtureIds }] },
                });
            return Reflect.get(delegate, operation, delegateReceiver);
          },
        });
      if (property === "user")
        return new Proxy(target.user, {
          get(delegate, operation, delegateReceiver) {
            if (operation === "findMany")
              return (args: Prisma.UserFindManyArgs) =>
                delegate.findMany({
                  ...args,
                  where: { AND: [args.where ?? {}, { id: fixtureIds }] },
                });
            return Reflect.get(delegate, operation, delegateReceiver);
          },
        });
      if (property === "holiday")
        return new Proxy(target.holiday, {
          get(delegate, operation, delegateReceiver) {
            if (operation === "findMany")
              return (args: Prisma.HolidayFindManyArgs) =>
                delegate.findMany({
                  ...args,
                  where: {
                    AND: [args.where ?? {}, { nameEn: { startsWith: prefix } }],
                  },
                });
            return Reflect.get(delegate, operation, delegateReceiver);
          },
        });
      return Reflect.get(target, property, receiver);
    },
  });
}
const scheduler = fixtures.wrappedTransactions(scope);

function day(date = today, time = "10:00"): BusinessDay {
  return {
    now: fixedClock(deadlineInstant(date, time)).now(),
    date,
    workingDay: isWorkingDay(date, holidays),
  };
}
function run(
  job: Job,
  snapshot = day(),
  queuePush = false,
  source: TaskDatabase = scheduler,
) {
  return runMorningReminder(source, job, snapshot, { queuePush });
}
async function task(data: Partial<Prisma.TaskUncheckedCreateInput> = {}) {
  const item = await fixtures.fixtureTask({
    createdAt: deadlineInstant("2026-10-01", "10:00"),
    dueDate: calendarDateToStorage("2026-10-26"),
    ...data,
  });
  taskIds.add(item.id);
  return item;
}
function notices() {
  return database.notification.findMany({
    where: { taskId: fixtureIds },
    orderBy: [{ type: "asc" }, { userId: "asc" }],
  });
}
function escalations(id?: string) {
  return database.activity.findMany({
    where: { type: "ESCALATED", taskId: id ?? { in: [...taskIds] } },
    orderBy: { createdAt: "asc" },
  });
}
function event(
  item: Task,
  type: string,
  date: string,
  data: Prisma.InputJsonObject,
) {
  return database.activity.create({
    data: {
      taskId: item.id,
      actorId: actors.requester.id,
      type,
      data,
      createdAt: deadlineInstant(date, "10:00"),
    },
  });
}
async function holiday(date: string) {
  const value = calendarDateToStorage(date);
  if (await database.holiday.findUnique({ where: { date: value } }))
    throw new Error(
      "The reminder fixture holiday already exists; refusing to overwrite it.",
    );
  await database.holiday.create({
    data: { date: value, nameEn: prefix, nameAr: prefix },
  });
  holidays.add(date);
}

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  ownsRuns = false;
  holidays.clear();
  taskIds.clear();
  if (await database.jobRun.count({ where: { runKey: { in: runKeys } } }))
    throw new Error(
      "The reminder fixture run keys already exist; refusing to overwrite them.",
    );
  ownsRuns = true;
  actors = await fixtures.createActors();
});
afterEach(async () => {
  if (ownsRuns)
    await database.jobRun.deleteMany({ where: { runKey: { in: runKeys } } });
  await database.holiday.deleteMany({
    where: { nameEn: { startsWith: prefix } },
  });
  await fixtures.cleanup();
});
afterAll(fixtures.dispose);

describe("07:00 Bahrain reminder scheduling", () => {
  test.each(jobs)(
    "%s skips before 07:00, Friday, Saturday and a holiday without a successful run",
    async (job) => {
      await task({ dueDate: calendarDateToStorage("2026-10-21") });
      expect(await run(job, day(today, "06:59"))).toBeNull();
      expect(await run(job, day("2026-10-30"))).toBeNull();
      expect(await run(job, day("2026-10-31"))).toBeNull();
      await holiday(today);
      expect(await run(job)).toBeNull();
      expect(await run(job, { ...day(), workingDay: true })).toBeNull();
      expect(
        await database.jobRun.count({ where: { runKey: { in: runKeys } } }),
      ).toBe(0);
      expect(await notices()).toEqual([]);
    },
  );

  test.each(jobs)(
    "%s runs at exactly 07:00 and repeated/concurrent ticks preserve one checkpoint",
    async (job) => {
      await task({
        acceptance: job === "inbox" ? "PENDING" : "ACCEPTED",
        status: job === "review" ? "IN_REVIEW" : "TODO",
        reviewerId: job === "review" ? actors.reviewer.id : null,
        createdAt: deadlineInstant("2026-10-26", "10:00"),
      });
      const snapshot = day(today, "07:00");
      const results = await Promise.all(
        Array.from({ length: 4 }, () => run(job, snapshot)),
      );
      expect(results.filter((result) => result?.recorded)).toHaveLength(1);
      const key = `${job === "review" ? "reviewwait" : job}:${today}`;
      const original = await database.jobRun.findUniqueOrThrow({
        where: { runKey: key },
      });
      expect(original).toMatchObject({
        job,
        ok: true,
        startedAt: snapshot.now,
        finishedAt: snapshot.now,
      });
      const stored = await notices();
      expect(stored).toHaveLength(job === "review" ? 0 : 1);
      expect((await run(job))?.recorded).toBe(false);
      expect(
        await database.jobRun.findUniqueOrThrow({ where: { runKey: key } }),
      ).toEqual(original);
      expect(await notices()).toEqual(stored);
    },
  );
});

describe("overdue requester notices and escalation", () => {
  test("notifies at two working days and escalates at five, with system actors and count-free task metadata", async () => {
    const eligible = await task({
      dueDate: calendarDateToStorage("2026-10-21"),
    });
    expect(await run("overdue", day(), true)).toMatchObject({
      runKey: `overdue:${today}`,
      recorded: true,
      notices: 4,
      waiting: 0,
      escalations: 1,
    });
    const stored = await notices();
    expect(stored.map(({ type, userId }) => [type, userId])).toEqual([
      ["ESCALATED", actors.admin.id],
      ["ESCALATED", actors.executive.id],
      ["ESCALATED", actors.manager.id],
      ["OVERDUE_REQUESTER", actors.requester.id],
    ]);
    for (const notice of stored) {
      expect(notice.actorId).toBeNull();
      expect(notice.data).toEqual({ dueDate: "2026-10-21" });
      expect(notice.pushedAt).toBeNull();
      expect(notice.pushHeldAt).toEqual(
        notice.type === "ESCALATED" ? null : day().now,
      );
    }
    const history = await escalations(eligible.id);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      actorId: null,
      data: { dueDate: "2026-10-21" },
      createdAt: day().now,
    });
    await run("overdue", day("2026-10-29"), true);
    expect(await notices()).toEqual(stored);
    expect(await escalations(eligible.id)).toEqual(history);

    await database.task.update({
      where: { id: eligible.id },
      data: { dueDate: calendarDateToStorage("2026-10-20") },
    });
    await run("overdue", day("2026-11-01"), true);
    expect(await notices()).toHaveLength(8);
    expect((await escalations(eligible.id)).map(({ data }) => data)).toEqual([
      { dueDate: "2026-10-21" },
      { dueDate: "2026-10-20" },
    ]);
  });

  test("skips younger, private, unaccepted, closed and undated work, and excludes inactive management", async () => {
    const boundary = await task();
    await task({ dueDate: calendarDateToStorage("2026-10-27") });
    await task({ dueDate: calendarDateToStorage("2026-10-29") });
    await task({
      dueDate: calendarDateToStorage("2026-10-21"),
      isPrivate: true,
    });
    await task({ acceptance: "PENDING" });
    await task({ acceptance: "DECLINED" });
    await task({ status: "DONE" });
    await task({ status: "DROPPED" });
    await task({ dueDate: null });
    await task({ requesterId: actors.owner.id });
    await task({ createdAt: deadlineInstant("2026-10-29", "10:00") });
    expect((await run("overdue"))?.notices).toBe(1);
    expect((await notices()).map(({ taskId }) => taskId)).toEqual([
      boundary.id,
    ]);
    expect(await escalations()).toEqual([]);

    await database.user.update({
      where: { id: actors.manager.id },
      data: { active: false },
    });
    await database.user.update({
      where: { id: actors.executive.id },
      data: { role: "MEMBER" },
    });
    const old = await task({ dueDate: calendarDateToStorage("2026-10-21") });
    await run("overdue", day("2026-10-29"));
    expect(
      (await notices())
        .filter(({ taskId, type }) => taskId === old.id && type === "ESCALATED")
        .map(({ userId }) => userId),
    ).toEqual([actors.admin.id]);
  });

  test("uses holidays and applies a threshold saved by an administrator to the next reminder run", async () => {
    const eligible = await task();
    await holiday("2026-10-27");
    await fixtures.withSetting("overdue.escalateAfterWD", 5, async () => {
      expect((await run("overdue"))?.notices).toBe(0);
      expect(await run("overdue", day("2026-10-29"))).toMatchObject({
        notices: 1,
        escalations: 0,
      });
      expect((await notices())[0].taskId).toBe(eligible.id);
      const current = await getAdminThresholds(database, actors.admin);
      await saveAdminThresholds(
        database,
        actors.admin,
        {
          revision: current.revision,
          values: { ...current.values, overdueEscalation: 2 },
        },
        fixedClock(day("2026-10-29").now),
      );
      expect((await run("overdue", day("2026-11-01")))?.escalations).toBe(1);
      expect(await escalations(eligible.id)).toHaveLength(1);
    });
  });

  test("an immediate configured threshold still requires the effective deadline to be strictly past", async () => {
    const past = await task({
      dueDate: calendarDateToStorage(today),
      dueTime: "09:59",
    });
    await task({ dueDate: calendarDateToStorage(today), dueTime: "10:00" });
    await task({ dueDate: calendarDateToStorage(today), dueTime: "10:01" });
    await task({ dueDate: calendarDateToStorage(today), dueTime: null });
    await fixtures.withSetting(
      "overdue.notifyRequesterAfterWD",
      0,
      async () => {
        expect((await run("overdue"))?.notices).toBe(1);
        expect((await notices()).map(({ taskId }) => taskId)).toEqual([
          past.id,
        ]);
      },
    );
  });

  test("an inactive requester receives no cross-owner reminder", async () => {
    await task();
    await database.user.update({
      where: { id: actors.requester.id },
      data: { active: false },
    });
    expect((await run("overdue"))?.notices).toBe(0);
    expect(await notices()).toEqual([]);
  });
});

describe("Inbox and review waiting periods", () => {
  test("Inbox counts one-day waits in the digest and notifies the requester after two working days only once per task", async () => {
    const older = await task({
      acceptance: "PENDING",
      createdAt: deadlineInstant("2026-10-26", "10:00"),
    });
    await task({
      acceptance: "PENDING",
      createdAt: deadlineInstant("2026-10-27", "10:00"),
    });
    await task({ acceptance: "PENDING", createdAt: day().now });
    await task({ acceptance: "DECLINED" });
    await task({ acceptance: "PENDING", status: "DROPPED" });
    await task({ acceptance: "PENDING", isPrivate: true });
    await task();
    expect(await run("inbox", day(), true)).toMatchObject({
      notices: 1,
      waiting: 2,
      escalations: 0,
    });
    const stored = await notices();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      type: "REQUEST_NO_RESPONSE",
      taskId: older.id,
      userId: actors.requester.id,
      actorId: null,
      data: {},
      pushHeldAt: day().now,
    });
    await run("inbox", day("2026-10-29"), true);
    expect(
      (await notices()).filter(({ taskId }) => taskId === older.id),
    ).toEqual(stored);
    expect(
      (await notices()).every(({ type }) => type === "REQUEST_NO_RESPONSE"),
    ).toBe(true);
  });

  test("Inbox clocks reset only on a real reassignment, not clarification or generic ownership metadata", async () => {
    const reassigned = await task({ acceptance: "PENDING" });
    await event(reassigned, "OWNER_CHANGED", "2026-10-26", {
      action: "REASSIGN",
      from: actors.outsider.id,
      to: actors.owner.id,
    });
    await event(reassigned, "OWNER_CHANGED", "2026-10-27", {
      action: "REASSIGN",
      from: actors.creator.id,
      to: actors.owner.id,
    });
    await event(reassigned, "COMMENTED", today, { action: "ASK" });
    const old = await task({ acceptance: "PENDING" });
    await event(old, "OWNER_CHANGED", today, {
      from: actors.creator.id,
      to: actors.owner.id,
    });
    await event(old, "COMMENTED", today, { action: "REPLY" });
    expect(await run("inbox")).toMatchObject({ waiting: 2, notices: 1 });
    expect((await notices()).map(({ taskId }) => taskId)).toEqual([old.id]);
  });

  test("waiting thresholds respect holidays, recipient eligibility and configured values", async () => {
    await task({
      acceptance: "PENDING",
      createdAt: deadlineInstant("2026-10-27", "10:00"),
    });
    await task({
      acceptance: "PENDING",
      ownerId: actors.outsider.id,
      createdAt: deadlineInstant("2026-10-26", "10:00"),
    });
    await database.user.update({
      where: { id: actors.outsider.id },
      data: { active: false },
    });
    await holiday("2026-10-27");
    expect(await run("inbox")).toMatchObject({ waiting: 1, notices: 0 });
    await fixtures.withSetting("inbox.remindReceiverAfterWD", 2, async () => {
      await fixtures.withSetting(
        "inbox.notifyRequesterAfterWD",
        1,
        async () => {
          expect(await run("inbox", day("2026-10-29"))).toMatchObject({
            waiting: 1,
            notices: 2,
          });
        },
      );
    });
  });

  test("review waits use the latest review entry with creation fallback, and never create review pushes", async () => {
    await task({
      status: "IN_REVIEW",
      reviewerId: actors.reviewer.id,
      createdAt: deadlineInstant("2026-10-27", "10:00"),
    });
    const reentered = await task({
      status: "IN_REVIEW",
      reviewerId: actors.reviewer.id,
    });
    await event(reentered, "STATUS_CHANGED", "2026-10-21", { to: "IN_REVIEW" });
    await event(reentered, "STATUS_CHANGED", "2026-10-27", {
      to: "IN_PROGRESS",
    });
    await event(reentered, "STATUS_CHANGED", today, { to: "IN_REVIEW" });
    const waiting = await task({
      status: "IN_REVIEW",
      reviewerId: actors.reviewer.id,
    });
    await event(waiting, "STATUS_CHANGED", "2026-10-27", { to: "IN_REVIEW" });
    await event(waiting, "COMMENTED", today, {});
    await task({ status: "IN_REVIEW", reviewerId: null });
    await task({
      status: "IN_REVIEW",
      reviewerId: actors.reviewer.id,
      isPrivate: true,
    });
    await task({ status: "IN_REVIEW", reviewerId: actors.outsider.id });
    await database.user.update({
      where: { id: actors.outsider.id },
      data: { active: false },
    });
    await task({
      status: "IN_REVIEW",
      reviewerId: actors.reviewer.id,
      acceptance: "DECLINED",
    });
    expect(await run("review", day(), true)).toMatchObject({
      waiting: 2,
      notices: 0,
      escalations: 0,
    });
    expect(await notices()).toEqual([]);
    await fixtures.withSetting("review.remindReviewerAfterWD", 3, async () => {
      expect((await run("review", day("2026-10-29")))?.waiting).toBe(0);
    });
  });
});

test.each(["notification", "activity"] as const)(
  "a failed %s write rolls back the notices, escalation audit and successful checkpoint",
  async (delegate) => {
    const item = await task({ dueDate: calendarDateToStorage("2026-10-21") });
    const fault = fixtures.wrappedTransactions((transaction) => {
      const scoped = scope(transaction);
      return new Proxy(scoped, {
        get(target, property, receiver) {
          if (property === delegate)
            return new Proxy(target[property], {
              get(member, operation, memberReceiver) {
                if (operation === "createMany" || operation === "create")
                  return () => {
                    throw new Error("Synthetic reminder write failure");
                  };
                return Reflect.get(member, operation, memberReceiver);
              },
            });
          return Reflect.get(target, property, receiver);
        },
      });
    });
    await expect(run("overdue", day(), true, fault)).rejects.toMatchObject({
      code: "UNAVAILABLE",
    });
    expect(await notices()).toEqual([]);
    expect(await escalations(item.id)).toEqual([]);
    expect(
      (
        await database.jobRun.findUnique({
          where: { runKey: `overdue:${today}` },
        })
      )?.ok,
    ).not.toBe(true);
    expect((await run("overdue", day(), true))?.recorded).toBe(true);
    expect(await notices()).toHaveLength(4);
    expect(await escalations(item.id)).toHaveLength(1);
  },
);
