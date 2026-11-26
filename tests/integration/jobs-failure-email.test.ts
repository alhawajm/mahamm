import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
  vi,
} from "vitest";
import type { Prisma } from "../../src/generated/prisma/client";
import { failureSummaryNotificationKeyPrefix } from "../../src/lib/notifications";
import { deliverFailureSummaryEmails } from "../../src/server/jobs/failure-email";
import type { Mailer } from "../../src/server/notify/graph-mailer";
import {
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("failure-email");
const { database, prefix } = fixtures;
const date = "2026-10-27";
const appOrigin = "https://mahamm.example.invalid";
let actors: TaskActors;

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
  await database.user.update({
    where: { id: actors.admin.id },
    data: { email: `${prefix}@raedat.online` },
  });
});
afterEach(async () => {
  await database.jobRun.deleteMany({
    where: { runKey: { startsWith: `failure-summary:email:${prefix}` } },
  });
  await fixtures.cleanup();
});
afterAll(fixtures.dispose);

function notice(
  userId = actors.admin.id,
  overrides: Partial<Prisma.NotificationUncheckedCreateInput> = {},
) {
  return database.notification.create({
    data: {
      type: "JOB_FAILURE_SUMMARY",
      userId,
      dedupeKey: `${failureSummaryNotificationKeyPrefix}${userId}:${date}`,
      data: { date, failedRuns: 2, affectedJobs: 1 },
      createdAt: instant,
      ...overrides,
    },
  });
}

test("one concurrent email is accepted and the in-app fallback is suppressed", async () => {
  const summary = await notice();
  const send = vi
    .fn<Mailer["send"]>()
    .mockResolvedValue({ status: "accepted" });
  const runtime = { appOrigin, mailer: { send } };
  const outcomes = await Promise.all(
    Array.from({ length: 3 }, () =>
      deliverFailureSummaryEmails(database, date, instant, runtime),
    ),
  );
  expect(outcomes.map(({ accepted }) => accepted).sort()).toEqual([0, 0, 1]);
  expect(send).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      to: `${prefix}@raedat.online`,
      text: expect.stringContaining("2 scheduled runs failed across 1 job"),
    }),
  );
  await expect(
    database.notification.findUnique({ where: { id: summary.id } }),
  ).resolves.toMatchObject({ emailedAt: instant });
});

test.each(["rejected", "exception"] as const)(
  "preserves the fallback after a %s result without a duplicate send",
  async (outcome) => {
    const summary = await notice();
    const send = vi.fn<Mailer["send"]>();
    if (outcome === "exception")
      send.mockRejectedValue(new Error("private error"));
    else
      send.mockResolvedValue({ status: "rejected", code: "PROVIDER_REJECTED" });
    const runtime = { appOrigin, mailer: { send } };
    await expect(
      deliverFailureSummaryEmails(database, date, instant, runtime),
    ).resolves.toEqual({ accepted: 0, fallback: 1 });
    await expect(
      deliverFailureSummaryEmails(database, date, instant, runtime),
    ).resolves.toEqual({ accepted: 0, fallback: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    await expect(
      database.notification.findUnique({ where: { id: summary.id } }),
    ).resolves.toMatchObject({ emailedAt: null });
  },
);

test("skips malformed, read, old and unauthorized summaries", async () => {
  await notice(actors.admin.id, {
    data: { date, failedRuns: 2, affectedJobs: 1, privateDetails: "hidden" },
  });
  await notice(actors.requester.id);
  await notice(actors.admin.id, {
    dedupeKey: `${failureSummaryNotificationKeyPrefix}${actors.admin.id}:forged`,
  });
  await notice(actors.admin.id, {
    data: { date: "2026-10-26", failedRuns: 1, affectedJobs: 1 },
    dedupeKey: `${failureSummaryNotificationKeyPrefix}${actors.admin.id}:2026-10-26`,
  });
  await notice(actors.admin.id, {
    readAt: instant,
    dedupeKey: `${failureSummaryNotificationKeyPrefix}${actors.admin.id}:read`,
  });
  const send = vi.fn<Mailer["send"]>();
  await expect(
    deliverFailureSummaryEmails(database, date, instant, {
      appOrigin,
      mailer: { send },
    }),
  ).resolves.toEqual({ accepted: 0, fallback: 0 });
  expect(send).not.toHaveBeenCalled();
});
