import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import type { Prisma, Task } from "../../src/generated/prisma/client";
import { fixedClock } from "../../src/lib/clock";
import {
  overviewAttentionDecisionSchema,
  overviewAttentionSchema,
} from "../../src/lib/overview-attention";
import { calendarDateToStorage } from "../../src/lib/time";
import {
  readOverviewAttention,
  submitOverviewAttentionDecision,
} from "../../src/server/services/overview-attention";
import { taskDecisionRevision } from "../../src/server/services/task-decisions";
import {
  before,
  clock,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("overview-attention");
const {
  activity,
  database,
  fixtureTask,
  fixtureProject,
  withSetting,
  wrappedTransactions,
} = fixtures;
let actors: TaskActors;

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(fixtures.cleanup);
afterAll(fixtures.dispose);

test("checks management access using the current authenticated record", async () => {
  await expect(
    readOverviewAttention(database, null, clock),
  ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  await expect(
    readOverviewAttention(database, actors.owner, clock),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  for (const actor of [actors.manager, actors.executive, actors.admin]) {
    const data = overviewAttentionSchema.parse(
      await readOverviewAttention(database, actor, clock),
    );
    expect(data.actorId).toBe(actor.id);
    expect(data.today).toBe("2026-10-28");
    expect(data.updatedAt).toBe("2026-10-28T07:00:00.000Z");
  }
  await database.user.update({
    where: { id: actors.admin.id },
    data: { active: false },
  });
  await expect(
    readOverviewAttention(database, actors.admin, clock),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
});

test("projects only the five earliest visible exceptions, including no private work", async () => {
  const project = await fixtureProject();
  const date = calendarDateToStorage("2010-10-24");
  const early = await fixtureTask({
    dueDate: date,
    dueTime: "08:00",
    projectId: project.id,
  });
  const middle = await fixtureTask({
    dueDate: date,
    dueTime: "13:00",
    status: "IN_PROGRESS",
  });
  const later = await fixtureTask({ dueDate: date, status: "IN_REVIEW" });
  const tiedDate = calendarDateToStorage("2010-10-25");
  const ties = await Promise.all([
    fixtureTask({ dueDate: tiedDate }),
    fixtureTask({ dueDate: tiedDate }),
  ]);
  await fixtureTask({ dueDate: calendarDateToStorage("2010-10-26") });

  const preceding = { dueDate: calendarDateToStorage("2010-10-21") };
  await Promise.all([
    fixtureTask({
      ...preceding,
      isPrivate: true,
      ownerId: actors.manager.id,
      creatorId: actors.manager.id,
    }),
    fixtureTask({
      ...preceding,
      isPrivate: true,
      ownerId: actors.owner.id,
      creatorId: actors.owner.id,
    }),
    fixtureTask({ ...preceding, acceptance: "PENDING" }),
    fixtureTask({ ...preceding, acceptance: "DECLINED" }),
    fixtureTask({ ...preceding, status: "DROPPED" }),
    fixtureTask({ ...preceding, status: "DONE", completedAt: before }),
    fixtureTask({ ...preceding, createdAt: new Date("2026-10-29T06:00:00Z") }),
  ]);

  const data = overviewAttentionSchema.parse(
    await readOverviewAttention(database, actors.manager, clock),
  );
  expect(data.tasks.map(({ id }) => id)).toEqual([
    early.id,
    middle.id,
    later.id,
    ...ties.map(({ id }) => id).sort(),
  ]);
  expect(data.tasks[0]).toEqual({
    id: early.id,
    title: early.title,
    dueDate: "2010-10-24",
    dueTime: "08:00",
    owner: {
      id: actors.owner.id,
      nameEn: actors.owner.nameEn,
      nameAr: null,
      active: true,
    },
    requesterId: actors.requester.id,
    project: { id: project.id, name: project.name },
    daysLate: expect.any(Number),
    canHandOver: true,
    canSplit: true,
    revision: expect.stringMatching(/^[a-f0-9]{64}$/u),
  });
});

test("uses the current escalation threshold and subtracts existing holidays", async () => {
  const task = await fixtureTask({
    dueDate: calendarDateToStorage("2010-10-24"),
  });
  const holiday = calendarDateToStorage("2010-11-01");
  const upcoming = calendarDateToStorage("2090-11-02");
  const original = await database.holiday.findMany({
    where: { date: { in: [holiday, upcoming] } },
  });
  expect(original).toHaveLength(0);
  const threshold = "overdue.escalateAfterWD";
  try {
    await withSetting(threshold, 0, async () => {
      const baseline = await readOverviewAttention(
        database,
        actors.manager,
        clock,
      );
      const beforeHoliday = baseline.tasks.find(
        ({ id }) => id === task.id,
      )?.daysLate;
      if (beforeHoliday === undefined)
        throw new Error("Fixture needs to be among the oldest tasks.");
      await database.holiday.createMany({
        data: [
          { date: holiday, nameEn: "Overview fixture", nameAr: "عطلة اختبار" },
          { date: upcoming, nameEn: "Upcoming fixture", nameAr: "عطلة مقبلة" },
        ],
      });
      await withSetting(threshold, beforeHoliday, async () => {
        const excluded = await readOverviewAttention(
          database,
          actors.manager,
          clock,
        );
        expect(excluded.tasks.some(({ id }) => id === task.id)).toBe(false);
      });
      await withSetting(threshold, beforeHoliday - 1, async () => {
        const included = await readOverviewAttention(
          database,
          actors.manager,
          clock,
        );
        expect(included.tasks.find(({ id }) => id === task.id)?.daysLate).toBe(
          beforeHoliday - 1,
        );
        expect(included.holidays).toEqual(
          expect.arrayContaining(["2010-11-01", "2090-11-02"]),
        );
      });
    });
  } finally {
    await database.holiday.deleteMany({
      where: { date: { in: [holiday, upcoming] } },
    });
  }
});

test("requires a deadline to have passed even when escalation is set to zero", async () => {
  const fixedNow = fixedClock(new Date("2005-01-19T07:00:00Z"));
  const createdAt = new Date("2005-01-19T05:00:00Z");
  const dueDate = calendarDateToStorage("2005-01-19");
  const pastDue = await fixtureTask({ dueDate, dueTime: "09:59", createdAt });
  await fixtureTask({ dueDate, dueTime: "10:00", createdAt });
  await fixtureTask({ dueDate, dueTime: "10:01", createdAt });
  await fixtureTask({ dueDate, createdAt });
  await withSetting("overdue.escalateAfterWD", 0, async () => {
    const data = await readOverviewAttention(
      database,
      actors.manager,
      fixedNow,
    );
    expect(data.tasks.map(({ id, daysLate }) => ({ id, daysLate }))).toEqual([
      { id: pastDue.id, daysLate: 0 },
    ]);
  });
});

function decisionContext(task: Task) {
  return {
    taskId: task.id,
    decisionId: randomUUID(),
    revision: taskDecisionRevision(task),
  };
}

const overdueDate = calendarDateToStorage("2010-10-24");

test("New date applies the ordinary date change once and replays a simultaneous request", async () => {
  const task = await fixtureTask({ dueDate: overdueDate, dueTime: "14:30" });
  const data = await readOverviewAttention(database, actors.manager, clock);
  const row = data.tasks.find(({ id }) => id === task.id);
  expect(row).toBeDefined();
  const decision = overviewAttentionDecisionSchema.parse({
    action: "NEW_DATE",
    taskId: task.id,
    revision: row?.revision,
    decisionId: randomUUID().toUpperCase(),
    dueDate: "2026-11-02",
  });
  expect(decision.decisionId).toBe(decision.decisionId.toLowerCase());
  const submit = () =>
    submitOverviewAttentionDecision(database, actors.manager, decision, clock);
  const [first, second] = await Promise.all([submit(), submit()]);
  expect(first).toMatchObject({
    dueDate: calendarDateToStorage("2026-11-02"),
    dueTime: "14:30",
    status: "TODO",
    ownerId: task.ownerId,
  });
  expect(first).toEqual(second);
  await expect(submit()).resolves.toEqual(first);
  const events = await activity(task.id);
  expect(events.map(({ type }) => type).sort()).toEqual([
    "DUE_CHANGED",
    "OVERVIEW_DECISION_RECEIPT",
  ]);
  expect(
    events.find(({ type }) => type === "OVERVIEW_DECISION_RECEIPT")?.data,
  ).toEqual({ requestHash: expect.stringMatching(/^[a-f0-9]{64}$/u) });
  await fixtures.unchangedAfterRejection(
    first,
    () =>
      submitOverviewAttentionDecision(
        database,
        actors.manager,
        {
          ...decision,
          action: "NEW_DATE",
          dueDate: "2026-11-03",
        },
        clock,
      ),
    "CONFLICT",
  );
});

test("Hand over and Drop keep the existing ownership, notice and lifecycle rules", async () => {
  const task = await fixtureTask({
    dueDate: overdueDate,
    status: "IN_PROGRESS",
    plannedDate: calendarDateToStorage("2026-10-28"),
  });
  const handover = overviewAttentionDecisionSchema.parse({
    ...decisionContext(task),
    action: "HAND_OVER",
    ownerId: actors.outsider.id,
  });
  const changed = await submitOverviewAttentionDecision(
    database,
    actors.executive,
    handover,
    clock,
  );
  expect(changed).toMatchObject({
    dueDate: task.dueDate,
    status: "IN_PROGRESS",
    ownerId: actors.outsider.id,
    plannedDate: null,
    acceptance: "ACCEPTED",
  });
  await expect(
    submitOverviewAttentionDecision(
      database,
      actors.executive,
      handover,
      clock,
    ),
  ).resolves.toEqual(changed);
  await expect(
    database.notification.findMany({
      where: {
        taskId: task.id,
        userId: actors.outsider.id,
        type: "DIRECT_ASSIGNED",
      },
    }),
  ).resolves.toHaveLength(1);
  const drop = overviewAttentionDecisionSchema.parse({
    ...decisionContext(changed),
    action: "DROP",
    reason: "  This work has been replaced. ",
  });
  const dropped = await submitOverviewAttentionDecision(
    database,
    actors.admin,
    drop,
    clock,
  );
  expect(dropped).toMatchObject({
    status: "DROPPED",
    dropReason: "This work has been replaced.",
  });
  await expect(
    submitOverviewAttentionDecision(database, actors.admin, drop, clock),
  ).resolves.toEqual(dropped);
  expect((await activity(task.id)).map(({ type }) => type).sort()).toEqual([
    "DROPPED",
    "OVERVIEW_DECISION_RECEIPT",
    "OVERVIEW_DECISION_RECEIPT",
    "OWNER_CHANGED",
  ]);
});

test("Overview Split hides unavailable choices and creates one linked follow-up across retries", async () => {
  const archived = await fixtureProject("ARCHIVED");
  const restricted = await fixtureTask({
    dueDate: overdueDate,
    projectId: archived.id,
  });
  const project = await fixtureProject("ACTIVE");
  const source = await fixtureTask({
    dueDate: overdueDate,
    projectId: project.id,
  });
  const data = await readOverviewAttention(database, actors.manager, clock);
  expect(data.tasks.find(({ id }) => id === restricted.id)?.canSplit).toBe(
    false,
  );
  expect(data.tasks.find(({ id }) => id === source.id)?.canSplit).toBe(true);

  const split = (task: Task) =>
    overviewAttentionDecisionSchema.parse({
      ...decisionContext(task),
      action: "SPLIT",
      title: "Prepare a shorter meeting agenda",
      dueDate: "2026-11-03",
    });
  await fixtures.unchangedAfterRejection(
    restricted,
    () =>
      submitOverviewAttentionDecision(
        database,
        actors.manager,
        split(restricted),
        clock,
      ),
    "INVALID_INPUT",
  );
  const decision = split(source);
  const submit = () =>
    submitOverviewAttentionDecision(database, actors.manager, decision, clock);
  const outcomes = await Promise.all([submit(), submit()]);
  expect(outcomes[0]).toMatchObject({
    status: "DROPPED",
    dueDate: source.dueDate,
  });
  expect(outcomes[0]).toEqual(outcomes[1]);
  const children = await database.task.findMany({
    where: {
      creatorId: actors.manager.id,
      title: "Prepare a shorter meeting agenda",
    },
  });
  expect(children).toEqual([
    expect.objectContaining({
      projectId: project.id,
      ownerId: source.ownerId,
      requesterId: source.requesterId,
      dueDate: calendarDateToStorage("2026-11-03"),
      status: "TODO",
      acceptance: "ACCEPTED",
    }),
  ]);
  const events = await activity(source.id);
  expect(events.map(({ type }) => type).sort()).toEqual([
    "DROPPED",
    "OVERVIEW_DECISION_RECEIPT",
    "SPLIT_INTO",
  ]);
  expect(events.find(({ type }) => type === "SPLIT_INTO")?.data).toEqual({
    followUpTaskId: children[0]?.id,
  });
});

test("requires current management access, visibility, revision and escalation at write time", async () => {
  const task = await fixtureTask({ dueDate: overdueDate });
  const decide = (
    actor: TaskActors[keyof TaskActors] | null,
    target: Task,
    revision?: string,
  ) =>
    submitOverviewAttentionDecision(
      database,
      actor,
      {
        ...decisionContext(target),
        ...(revision === undefined ? {} : { revision }),
        action: "DROP",
        reason: "No longer needed",
      },
      clock,
    );
  await fixtures.unchangedAfterRejection(
    task,
    () => decide(null, task),
    "UNAUTHENTICATED",
  );
  await fixtures.unchangedAfterRejection(
    task,
    () => decide(actors.owner, task),
    "FORBIDDEN",
  );
  await database.user.update({
    where: { id: actors.admin.id },
    data: { role: "MEMBER" },
  });
  await fixtures.unchangedAfterRejection(
    task,
    () => decide(actors.admin, task),
    "FORBIDDEN",
  );
  await fixtures.unchangedAfterRejection(
    task,
    () => decide(actors.manager, task, "0".repeat(64)),
    "CONFLICT",
  );
  await withSetting("overdue.escalateAfterWD", 100_000, async () => {
    await fixtures.unchangedAfterRejection(
      task,
      () => decide(actors.manager, task),
      "CONFLICT",
    );
  });
  const privateTask = await fixtureTask({
    dueDate: overdueDate,
    isPrivate: true,
    ownerId: actors.manager.id,
    creatorId: actors.manager.id,
    requesterId: actors.manager.id,
  });
  await fixtures.unchangedAfterRejection(
    privateTask,
    () => decide(actors.manager, privateTask),
    "NOT_FOUND",
  );
  for (const target of [
    await fixtureTask({ dueDate: overdueDate, acceptance: "PENDING" }),
    await fixtureTask({
      dueDate: overdueDate,
      status: "DONE",
      completedAt: before,
    }),
    await fixtureTask({
      dueDate: calendarDateToStorage("2026-10-28"),
      dueTime: "10:00",
    }),
  ]) {
    await fixtures.unchangedAfterRejection(
      target,
      () => decide(actors.manager, target),
      "CONFLICT",
    );
  }
});

test("a failed receipt rolls back the ordinary mutation and audit", async () => {
  const task = await fixtureTask({ dueDate: overdueDate });
  const decision = overviewAttentionDecisionSchema.parse({
    ...decisionContext(task),
    action: "NEW_DATE",
    dueDate: "2026-11-02",
  });
  const failing = wrappedTransactions((transaction) => {
    const wrapped = Object.create(transaction) as Prisma.TransactionClient;
    const delegate = Object.create(
      transaction.activity,
    ) as typeof transaction.activity;
    Object.defineProperty(delegate, "createMany", {
      value: (args: Prisma.ActivityCreateManyArgs) => {
        if (args.skipDuplicates) throw new Error("Receipt failure fixture");
        return transaction.activity.createMany(args);
      },
    });
    Object.defineProperty(wrapped, "activity", { value: delegate });
    return wrapped;
  });
  await fixtures.unchangedAfterRejection(
    task,
    () =>
      submitOverviewAttentionDecision(failing, actors.manager, decision, clock),
    "UNAVAILABLE",
  );
  await expect(
    submitOverviewAttentionDecision(database, actors.manager, decision, clock),
  ).resolves.toMatchObject({ dueDate: calendarDateToStorage("2026-11-02") });
});
