import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import { fixedClock } from "../../src/lib/clock";
import { calendarDateToStorage, deadlineInstant } from "../../src/lib/time";
import { getDigestContent } from "../../src/server/services/digest-content";
import { clock, taskFixtures, type TaskActors } from "../helpers/task-fixtures";

const fixtures = taskFixtures("digest-content");
const { database, fixtureTask } = fixtures;
let actors: TaskActors;

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(fixtures.cleanup);
afterAll(fixtures.dispose);

test("matches Inbox and personal My Day sections with current recipient authorization", async () => {
  const today = calendarDateToStorage("2026-10-28");
  const [pending, chairman, review, late, due, privateReview] =
    await Promise.all([
      fixtureTask({ acceptance: "PENDING", dueDate: null }),
      fixtureTask({
        acceptance: "PENDING",
        dueDate: null,
        requesterId: actors.executive.id,
      }),
      fixtureTask({
        ownerId: actors.outsider.id,
        reviewerId: actors.owner.id,
        status: "IN_REVIEW",
      }),
      fixtureTask({ dueDate: today, dueTime: "09:59" }),
      fixtureTask({ dueDate: today, dueTime: "10:00" }),
      fixtureTask({
        ownerId: actors.outsider.id,
        reviewerId: actors.owner.id,
        status: "IN_REVIEW",
        dueDate: today,
        isPrivate: true,
      }),
      fixtureTask({ acceptance: "PENDING", ownerId: actors.outsider.id }),
      fixtureTask({ acceptance: "PENDING", status: "DROPPED" }),
      fixtureTask({ acceptance: "DECLINED" }),
      fixtureTask({
        ownerId: actors.outsider.id,
        requesterId: actors.owner.id,
        dueDate: today,
      }),
      fixtureTask({ reviewerId: actors.owner.id, status: "TODO" }),
      fixtureTask({ plannedDate: today }),
      fixtureTask({ dueDate: today, status: "DONE" }),
    ]);
  const content = await getDigestContent(database, actors.owner, clock);
  expect(
    content.sections.map(({ kind, count, items }) => [
      kind,
      count,
      items.map(({ id }) => id),
    ]),
  ).toEqual([
    ["requests", 2, [chairman.id, pending.id]],
    ["review", 1, [review.id]],
    ["overdue", 1, [late.id]],
    ["today", 1, [due.id]],
  ]);
  const privateOwner = await getDigestContent(database, actors.outsider, clock);
  expect(
    privateOwner.sections.find(({ kind }) => kind === "today")?.count,
  ).toBe(1);
  expect(
    privateOwner.sections
      .find(({ kind }) => kind === "today")
      ?.items.map(({ id }) => id),
  ).not.toContain(privateReview.id);
  expect(
    (await getDigestContent(database, actors.admin, clock)).sections,
  ).toEqual([]);
});

test("marks current request and review waits after their latest handoffs on Bahrain working days", async () => {
  const day = deadlineInstant("2026-11-02", "10:00");
  const old = deadlineInstant("2026-10-28", "10:00");
  const lastWeek = deadlineInstant("2026-10-29", "10:00");
  const holiday = calendarDateToStorage("2026-11-01");
  const holidayAdded = await database.holiday.createMany({
    data: { date: holiday, nameEn: "Digest fixture", nameAr: "عطلة الاختبار" },
    skipDuplicates: true,
  });
  const request = { acceptance: "PENDING", dueDate: null } as const;
  const review = {
    ownerId: actors.outsider.id,
    reviewerId: actors.owner.id,
    status: "IN_REVIEW",
    createdAt: old,
  } as const;

  try {
    const [
      waiting,
      belowThreshold,
      reassigned,
      reviewWaiting,
      reviewReset,
      privateReview,
    ] = await Promise.all([
      fixtureTask({ ...request, createdAt: old }),
      fixtureTask({ ...request, createdAt: lastWeek }),
      fixtureTask({ ...request, createdAt: old }),
      fixtureTask(review),
      fixtureTask(review),
      fixtureTask({ ...review, isPrivate: true }),
    ]);
    await database.activity.createMany({
      data: [
        {
          taskId: reassigned.id,
          type: "OWNER_CHANGED",
          data: { action: "REASSIGN" },
          createdAt: old,
        },
        {
          taskId: reassigned.id,
          type: "OWNER_CHANGED",
          data: { action: "REASSIGN" },
          createdAt: lastWeek,
        },
        {
          taskId: waiting.id,
          type: "OWNER_CHANGED",
          data: { action: "TAKE" },
          createdAt: day,
        },
        {
          taskId: reviewWaiting.id,
          type: "STATUS_CHANGED",
          data: { to: "IN_REVIEW" },
          createdAt: lastWeek,
        },
        {
          taskId: reviewWaiting.id,
          type: "STATUS_CHANGED",
          data: { to: "IN_REVIEW" },
          createdAt: deadlineInstant("2026-11-03", "10:00"),
        },
        {
          taskId: reviewReset.id,
          type: "STATUS_CHANGED",
          data: { to: "IN_REVIEW" },
          createdAt: day,
        },
        {
          taskId: privateReview.id,
          type: "STATUS_CHANGED",
          data: { to: "IN_REVIEW" },
          createdAt: lastWeek,
        },
      ],
    });
    await fixtures.withSetting("inbox.remindReceiverAfterWD", 2, () =>
      fixtures.withSetting("review.remindReviewerAfterWD", 1, async () => {
        const content = await getDigestContent(
          database,
          actors.owner,
          fixedClock(day),
        );
        expect(
          content.sections.map(({ kind, count }) => [kind, count]),
        ).toEqual([
          ["requests", 3],
          ["review", 2],
        ]);
        const rows = content.sections.flatMap(({ items }) => items);
        expect(rows).toHaveLength(5);
        expect(
          Object.fromEntries(
            rows.map(({ id, waitingWorkingDays }) => [id, waitingWorkingDays]),
          ),
        ).toEqual({
          [waiting.id]: 2,
          [belowThreshold.id]: undefined,
          [reassigned.id]: undefined,
          [reviewWaiting.id]: 1,
          [reviewReset.id]: undefined,
        });
      }),
    );
  } finally {
    if (holidayAdded.count)
      await database.holiday.delete({ where: { date: holiday } });
  }
});

test("the explicit zero-day threshold marks a request created today", async () => {
  const task = await fixtureTask({ acceptance: "PENDING", dueDate: null });
  await fixtures.withSetting("inbox.remindReceiverAfterWD", 0, async () => {
    const content = await getDigestContent(database, actors.owner, clock);
    expect(content.sections[0].items).toEqual([
      { id: task.id, title: task.title, waitingWorkingDays: 0 },
    ]);
  });
});

test("reports only the latest weekend rollovers on Sunday and lists each task once", async () => {
  const saturdayDue = calendarDateToStorage("2026-10-31");
  const followingWeek = calendarDateToStorage("2026-11-03");
  const [late, moved, legacy, outside, closed] = await Promise.all([
    fixtureTask({ dueDate: saturdayDue, rolloverCount: 1 }),
    fixtureTask({ dueDate: followingWeek }),
    fixtureTask({ dueDate: followingWeek, rolloverCount: 2 }),
    fixtureTask({
      ownerId: actors.outsider.id,
      dueDate: followingWeek,
      isPrivate: true,
    }),
    fixtureTask({ dueDate: saturdayDue, status: "DONE" }),
  ]);
  const happened = deadlineInstant("2026-10-30", "00:05");
  const old = new Date(happened.getTime() - 1);
  await database.activity.createMany({
    data: [
      { taskId: late.id, type: "ROLLED_OVER", createdAt: happened },
      { taskId: moved.id, type: "ROLLED_OVER", createdAt: happened },
      { taskId: moved.id, type: "ROLLED_OVER", createdAt: happened },
      { taskId: outside.id, type: "ROLLED_OVER", createdAt: happened },
      { taskId: legacy.id, type: "ROLLED_OVER", createdAt: old },
      {
        taskId: legacy.id,
        type: "ROLLED_OVER",
        createdAt: deadlineInstant("2026-11-01", "08:00"),
      },
      { taskId: closed.id, type: "ROLLED_OVER", createdAt: happened },
    ],
  });

  const sunday = fixedClock(deadlineInstant("2026-11-01", "07:30"));
  const content = await getDigestContent(database, actors.owner, sunday);
  expect(content).toEqual({
    date: "2026-11-01",
    sections: [
      {
        kind: "overdue",
        count: 1,
        items: [{ id: late.id, title: late.title }],
      },
      {
        kind: "rollovers",
        count: 2,
        items: [{ id: moved.id, title: moved.title }],
      },
    ],
    remainingCount: 0,
  });
  const monday = fixedClock(deadlineInstant("2026-11-02", "07:30"));
  const next = await getDigestContent(database, actors.owner, monday);
  expect(next.sections.map(({ kind }) => kind)).toEqual(["overdue"]);
});

test("uses the current task privacy and active recipient state", async () => {
  const task = await fixtureTask({
    status: "IN_REVIEW",
    reviewerId: actors.reviewer.id,
  });
  expect(
    (await getDigestContent(database, actors.reviewer, clock)).sections[0]
      .items[0].id,
  ).toBe(task.id);
  await database.task.update({
    where: { id: task.id },
    data: { isPrivate: true },
  });
  await expect(
    getDigestContent(database, actors.reviewer, clock),
  ).resolves.toEqual({
    date: "2026-10-28",
    sections: [],
    remainingCount: 0,
  });
  await database.user.update({
    where: { id: actors.reviewer.id },
    data: { active: false },
  });
  await expect(
    getDigestContent(database, actors.reviewer, clock),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
});
