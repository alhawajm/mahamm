import { describe, expect, test, vi } from "vitest";
import { fixedClock, systemClock } from "../../src/lib/clock";
import { tickClock } from "../../src/server/jobs/arguments";
import { tick, type JobsDatabase } from "../../src/server/jobs/tick";

function fixture(count = 1) {
  const createMany = vi.fn().mockResolvedValue({ count });
  const database = { jobRun: { createMany } } as unknown as JobsDatabase;
  return { database, createMany };
}
describe("five-minute scheduler heartbeat", () => {
  test.each([
    ["2026-10-28T07:00:00.000Z", "2026-10-28T07:00:00.000Z"],
    ["2026-10-28T07:04:59.999Z", "2026-10-28T07:00:00.000Z"],
    ["2026-10-28T07:05:00.000Z", "2026-10-28T07:05:00.000Z"],
    ["2026-10-28T23:59:59.999Z", "2026-10-28T23:55:00.000Z"],
    ["2026-10-29T00:00:00.000Z", "2026-10-29T00:00:00.000Z"],
  ])("records injected %s in bucket %s", async (value, bucket) => {
    const { database, createMany } = fixture();
    const instant = new Date(value);
    expect(await tick(database, fixedClock(instant))).toEqual({
      job: "heartbeat",
      runKey: `heartbeat:${bucket}`,
      recorded: true,
    });
    expect(createMany).toHaveBeenCalledWith({
      data: [
        {
          job: "heartbeat",
          runKey: `heartbeat:${bucket}`,
          startedAt: instant,
          finishedAt: instant,
          ok: true,
        },
      ],
      skipDuplicates: true,
    });
  });
  test("reports an existing heartbeat without rewriting it", async () => {
    const { database } = fixture(0);
    expect(
      (await tick(database, fixedClock(new Date("2026-10-28T07:00:00.000Z"))))
        .recorded,
    ).toBe(false);
  });
  test.each([new Date(NaN), null as unknown as Date])(
    "validates the injected instant before database access %#",
    async (instant) => {
      const { database, createMany } = fixture();
      await expect(tick(database, { now: () => instant })).rejects.toThrow(
        RangeError,
      );
      expect(createMany).not.toHaveBeenCalled();
    },
  );
  test("does not report success after a database failure", async () => {
    const { database, createMany } = fixture();
    const failure = new Error("database unavailable");
    createMany.mockRejectedValue(failure);
    await expect(
      tick(database, fixedClock(new Date("2026-10-28T07:00:00.000Z"))),
    ).rejects.toBe(failure);
  });
});
describe("explicit scheduler simulation clock", () => {
  test("uses the boundary system clock when no simulation is supplied", () => {
    expect(tickClock([])).toBe(systemClock);
  });
  test.each([
    "2026-10-28T07:00:00Z",
    "2026-10-28T07:00:00.000Z",
    "2026-10-28T10:00:00+03:00",
    "2026-10-28T02:00:00-05:00",
  ])("normalizes an explicit ISO offset %s", (value) => {
    const clock = tickClock([`--now=${value}`]);
    expect(clock.now().toISOString()).toBe("2026-10-28T07:00:00.000Z");
    const returned = clock.now();
    returned.setUTCFullYear(2000);
    expect(clock.now().toISOString()).toBe("2026-10-28T07:00:00.000Z");
  });
  test.each([
    { args: ["--now"] },
    { args: ["--unknown=value"] },
    { args: ["--now=2026-10-28T07:00:00Z", "--now=2026-10-28T07:05:00Z"] },
  ])("rejects unknown or duplicated arguments %#", ({ args }) => {
    expect(() => tickClock(args)).toThrow(RangeError);
  });
  test.each([
    "",
    "1",
    "2026-02-30T07:00:00Z",
    "2026-10-28",
    "2026-10-28T07:00:00",
    "2026-10-28T24:00:00Z",
    "2026-10-28T07:60:00Z",
    "2026-10-28T07:00:60Z",
    "2026-10-28T07:00:00Z\n",
    "2026-10-28T07:00:00.1234Z",
    "2026-10-28T07:00:00+25:00",
    "0000-10-28T07:00:00Z",
  ])("rejects malformed or ambiguous instant %j", (value) => {
    expect(() => tickClock([`--now=${value}`])).toThrow(RangeError);
  });
});
