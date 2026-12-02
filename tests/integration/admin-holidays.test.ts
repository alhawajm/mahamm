import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import { adminHolidaysSchema } from "../../src/lib/admin-holidays";
import { overdueWorkingDays } from "../../src/lib/reminders";
import { calendarDateToStorage } from "../../src/lib/time";
import {
  createAdminHoliday,
  deleteAdminHoliday,
  getAdminHolidays,
  updateAdminHoliday,
} from "../../src/server/services/admin-holidays";
import { readReminderContext } from "../../src/server/services/reminder-context";
import {
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("admin-holidays");
const { database, prefix } = fixtures;
let actors: TaskActors;
const original = {
  date: "2091-02-27",
  nameEn: `${prefix} Holiday`,
  nameAr: "عطلة اختبار",
};
const moved = { ...original, date: "2091-03-03", nameAr: "عطلة اختبار معدّلة" };

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(async () => {
  await database.holiday.deleteMany({
    where: { nameEn: { startsWith: prefix } },
  });
  await fixtures.cleanup();
});
afterAll(fixtures.dispose);

test("requires a current active administrator for every calendar operation", async () => {
  await expect(getAdminHolidays(database, null)).rejects.toMatchObject({
    code: "UNAUTHENTICATED",
  });
  await createAdminHoliday(database, actors.admin, original);
  const commands = (actor: TaskActors["admin"]) => [
    () => getAdminHolidays(database, actor),
    () => createAdminHoliday(database, actor, moved),
    () =>
      updateAdminHoliday(database, actor, {
        previous: original,
        updated: moved,
      }),
    () => deleteAdminHoliday(database, actor, original),
  ];
  for (const actor of [actors.owner, actors.manager, actors.executive])
    for (const command of commands(actor))
      await expect(command()).rejects.toMatchObject({ code: "FORBIDDEN" });
  await database.user.update({
    where: { id: actors.admin.id },
    data: { active: false },
  });
  for (const command of commands(actors.admin))
    await expect(command()).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(
    database.holiday.findUnique({
      where: { date: calendarDateToStorage(original.date) },
    }),
  ).resolves.toMatchObject({
    nameEn: original.nameEn,
    nameAr: original.nameAr,
  });
});

test("adds, changes and removes an exact date without overwriting an occupied date", async () => {
  const populated = await createAdminHoliday(database, actors.admin, original);
  expect(adminHolidaysSchema.parse(populated).holidays).toContainEqual(
    original,
  );
  await createAdminHoliday(database, actors.admin, moved);
  await expect(
    createAdminHoliday(database, actors.admin, original),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(
    updateAdminHoliday(database, actors.admin, {
      previous: original,
      updated: { ...moved, nameEn: `${prefix} invalid replacement` },
    }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  const byDate = async () =>
    (await getAdminHolidays(database, actors.admin)).holidays.filter(
      ({ nameEn }) => nameEn.startsWith(prefix),
    );
  await expect(byDate()).resolves.toEqual([original, moved]);
  await deleteAdminHoliday(database, actors.admin, moved);
  await updateAdminHoliday(database, actors.admin, {
    previous: original,
    updated: moved,
  });
  await expect(
    deleteAdminHoliday(database, actors.admin, original),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(byDate()).resolves.toEqual([moved]);
  await deleteAdminHoliday(database, actors.admin, moved);
  await expect(byDate()).resolves.toEqual([]);
});

test("serializes an edit and a removal of the same snapshot to one winner", async () => {
  await createAdminHoliday(database, actors.admin, original);
  const results = await Promise.allSettled([
    updateAdminHoliday(database, actors.admin, {
      previous: original,
      updated: moved,
    }),
    deleteAdminHoliday(database, actors.admin, original),
  ]);
  expect(
    results.filter((result) => result.status === "fulfilled"),
  ).toHaveLength(1);
  const refused = results.find((result) => result.status === "rejected");
  expect(refused?.reason).toMatchObject({ code: "CONFLICT" });
  const remaining = (
    await getAdminHolidays(database, actors.admin)
  ).holidays.filter(({ nameEn }) => nameEn.startsWith(prefix));
  expect(remaining).toEqual(results[0].status === "fulfilled" ? [moved] : []);
});

test("effective working-day reads reflect configured holidays with no task or job rewrite", async () => {
  const due = calendarDateToStorage("2026-10-27");
  const holiday = { ...original, date: "2026-10-28" };
  const daysLate = async () =>
    database.$transaction(async (transaction) => {
      const today = "2026-10-28";
      const { holidays } = await readReminderContext(transaction, today);
      return overdueWorkingDays(due, null, today, instant, holidays);
    });
  await expect(daysLate()).resolves.toBe(1);
  await createAdminHoliday(database, actors.admin, holiday);
  await expect(daysLate()).resolves.toBe(0);
  await deleteAdminHoliday(database, actors.admin, holiday);
  await expect(daysLate()).resolves.toBe(1);
});
