import { describe, expect, test, vi } from "vitest";
import { fixedClock } from "../../src/lib/clock";
import type { Actor } from "../../src/server/auth/permissions";
import {
  completeOwnOnboarding,
  getOwnOnboarding,
  type OnboardingDatabase,
} from "../../src/server/services/onboarding";

const actor: Actor = { id: "welcome-self", role: "MEMBER", active: true };
const clock = fixedClock(new Date("2026-10-28T07:00:00.000Z"));
function fixture() {
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const findUnique = vi.fn().mockResolvedValue({ onboardedAt: clock.now() });
  const database = {
    user: { updateMany, findUnique },
  } as unknown as OnboardingDatabase;
  return { database, updateMany, findUnique };
}

describe("self-only Welcome completion", () => {
  test("reads only the active actor's completion marker", async () => {
    const { database, findUnique, updateMany } = fixture();
    findUnique.mockResolvedValue({ onboardedAt: null });
    await expect(getOwnOnboarding(database, actor)).resolves.toEqual({
      onboardedAt: null,
    });
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: actor.id, active: true },
      select: { onboardedAt: true },
    });
    expect(updateMany).not.toHaveBeenCalled();
  });
  test("writes only a first-completion marker and injected timestamp", async () => {
    const { database, updateMany } = fixture();
    await expect(
      completeOwnOnboarding(database, actor, {}, clock),
    ).resolves.toEqual({ onboardedAt: clock.now() });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: actor.id, active: true, onboardedAt: null },
      data: { onboardedAt: clock.now(), updatedAt: clock.now() },
    });
  });
  test("returns the original marker after an idempotent retry", async () => {
    const { database, updateMany, findUnique } = fixture();
    const original = new Date("2026-10-25T07:00:00.000Z");
    updateMany.mockResolvedValue({ count: 0 });
    findUnique.mockResolvedValue({ onboardedAt: original });
    await expect(
      completeOwnOnboarding(database, actor, {}, clock),
    ).resolves.toEqual({ onboardedAt: original });
  });
  test.each([null, undefined])(
    "denies missing actors before reads or writes %#",
    async (current) => {
      const { database, findUnique, updateMany } = fixture();
      await expect(
        completeOwnOnboarding(database, current, {}, clock),
      ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
      await expect(getOwnOnboarding(database, current)).rejects.toMatchObject({
        code: "UNAUTHENTICATED",
      });
      expect(findUnique).not.toHaveBeenCalled();
      expect(updateMany).not.toHaveBeenCalled();
    },
  );
  test.each([
    { ...actor, active: false },
    { ...actor, id: "" },
    { ...actor, role: "INVALID" } as unknown as Actor,
  ])("denies invalid actors before any database access %#", async (current) => {
    const { database, findUnique, updateMany } = fixture();
    await expect(
      completeOwnOnboarding(database, current, {}, clock),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(findUnique).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });
  test.each([
    null,
    undefined,
    [],
    "",
    { userId: "other" },
    { onboardedAt: "2026-10-28" },
    { role: "ADMIN" },
    { locale: "ar" },
  ])(
    "rejects nonempty, targeted or malformed completion input %#",
    async (input) => {
      const { database, updateMany } = fixture();
      await expect(
        completeOwnOnboarding(database, actor, input, clock),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
      expect(updateMany).not.toHaveBeenCalled();
    },
  );
  test("rejects an invalid clock before writes", async () => {
    const { database, updateMany } = fixture();
    await expect(
      completeOwnOnboarding(database, actor, {}, { now: () => new Date(NaN) }),
    ).rejects.toThrow(RangeError);
    expect(updateMany).not.toHaveBeenCalled();
  });
  test.each([null, { onboardedAt: null }])(
    "fails closed when the active row is absent or completion did not persist %#",
    async (state) => {
      const { database, updateMany, findUnique } = fixture();
      updateMany.mockResolvedValue({ count: 0 });
      findUnique.mockResolvedValue(state);
      await expect(
        completeOwnOnboarding(database, actor, {}, clock),
      ).rejects.toMatchObject({ code: "CONFLICT" });
    },
  );
});
