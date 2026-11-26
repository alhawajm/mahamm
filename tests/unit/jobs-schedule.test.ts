import { expect, test, vi } from "vitest";
import type { Prisma } from "../../src/generated/prisma/client";
import { fixedClock } from "../../src/lib/clock";
import { isDue, readJobSchedule } from "../../src/server/jobs/schedule";

function fixture(
  rows: { key: string; value: unknown }[],
  holiday: unknown = null,
) {
  const findMany = vi.fn().mockResolvedValue(rows);
  const findUnique = vi.fn().mockResolvedValue(holiday);
  const database = {
    setting: { findMany },
    holiday: { findUnique },
  } as unknown as Pick<Prisma.TransactionClient, "holiday" | "setting">;
  return { database, findMany, findUnique };
}

test("loads one Bahrain calendar day and the current quiet defaults per tick", async () => {
  const { database, findUnique, findMany } = fixture([
    { key: "quiet.start", value: "20:10" },
    { key: "quiet.end", value: "07:15" },
  ]);
  const now = new Date("2026-10-27T22:00:00Z");
  await expect(readJobSchedule(database, fixedClock(now))).resolves.toEqual({
    date: "2026-10-28",
    now,
    workingDay: true,
    defaultQuietStart: "20:10",
    defaultQuietEnd: "07:15",
  });
  expect(findUnique).toHaveBeenCalledExactlyOnceWith({
    where: { date: new Date("2026-10-28T00:00:00Z") },
    select: { date: true },
  });
  expect(findMany).toHaveBeenCalledTimes(1);
});

test("uses baseline defaults on a holiday if there are no valid saved settings", async () => {
  const now = new Date("2026-10-28T07:00:00Z");
  const { database } = fixture([{ key: "quiet.end", value: "broken" }], {
    date: now,
  });
  await expect(
    readJobSchedule(database, fixedClock(now)),
  ).resolves.toMatchObject({
    workingDay: false,
    defaultQuietStart: "19:00",
    defaultQuietEnd: "07:00",
  });
});

test("a weekend needs no holiday row to suppress working-day jobs", async () => {
  const { database, findUnique } = fixture([]);
  await expect(
    readJobSchedule(database, fixedClock(new Date("2026-10-30T07:00:00Z"))),
  ).resolves.toMatchObject({ workingDay: false });
  expect(findUnique).not.toHaveBeenCalled();
});

test("checks the inclusive boundary of a Bahrain schedule", () => {
  const now = new Date("2026-10-28T07:00:00Z");
  expect(isDue("2026-10-28", "10:00", now)).toBe(true);
  expect(isDue("2026-10-28", "10:01", now)).toBe(false);
  expect(isDue("2026-10-28", "10:60", now)).toBe(false);
});
