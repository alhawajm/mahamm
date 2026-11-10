import { afterEach, describe, expect, test, vi } from "vitest";
import { fixedClock, systemClock } from "../../src/lib/clock";

afterEach(() => vi.useRealTimers());

describe("injected clocks", () => {
  test("reads system time only through the real clock boundary", () => {
    vi.useFakeTimers();
    const first = new Date("2026-10-28T07:00:00.000Z");
    vi.setSystemTime(first);
    expect(systemClock.now()).toEqual(first);
    vi.setSystemTime(new Date("2026-10-29T21:05:00.000Z"));
    expect(systemClock.now().toISOString()).toBe("2026-10-29T21:05:00.000Z");
  });

  test("keeps the fixed instant after the input and returned Date are mutated", () => {
    const input = new Date("2026-10-28T07:00:00.000Z");
    const clock = fixedClock(input);
    input.setUTCFullYear(2030);
    const returned = clock.now();
    returned.setUTCDate(1);
    expect(clock.now().toISOString()).toBe("2026-10-28T07:00:00.000Z");
    expect(clock.now()).not.toBe(clock.now());
  });

  test("stays fixed as the ambient system clock advances", () => {
    vi.useFakeTimers();
    const clock = fixedClock(new Date("2026-10-28T07:00:00.000Z"));
    vi.setSystemTime(new Date("2030-01-01T00:00:00.000Z"));
    expect(clock.now().toISOString()).toBe("2026-10-28T07:00:00.000Z");
  });

  test("rejects an invalid injected instant", () => {
    expect(() => fixedClock(new Date(Number.NaN))).toThrow(RangeError);
  });
});
