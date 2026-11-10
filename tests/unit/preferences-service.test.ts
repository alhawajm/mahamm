import { describe, expect, test, vi } from "vitest";
import { Prisma } from "../../src/generated/prisma/client";
import { fixedClock } from "../../src/lib/clock";
import type { Preferences } from "../../src/lib/preferences";
import type { Actor } from "../../src/server/auth/permissions";
import {
  updateOwnPreferences,
  type PreferencesDatabase,
} from "../../src/server/services/preferences";

const actor: Actor = { id: "current-user", role: "MEMBER", active: true };
const clock = fixedClock(new Date("2026-10-28T07:00:00.000Z"));

function fixture() {
  const update = vi
    .fn<(input: unknown) => Promise<Preferences>>()
    .mockResolvedValue({ locale: "ar", theme: "SYSTEM" });
  const database = { user: { update } } as unknown as PreferencesDatabase;
  return { database, update };
}

describe("self-only preference service", () => {
  test("changes only the supplied field and injected timestamp", async () => {
    const { database, update } = fixture();
    await expect(
      updateOwnPreferences(database, actor, { locale: "ar" }, clock),
    ).resolves.toEqual({ locale: "ar", theme: "SYSTEM" });
    expect(update).toHaveBeenCalledWith({
      where: { id: actor.id, active: true },
      data: { locale: "ar", updatedAt: clock.now() },
      select: { locale: true, theme: true },
    });
  });
  test("supports a theme-only patch without replacing locale", async () => {
    const { database, update } = fixture();
    await updateOwnPreferences(database, actor, { theme: "LIGHT" }, clock);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { theme: "LIGHT", updatedAt: clock.now() },
      }),
    );
  });
  test.each([null, undefined])(
    "rejects unauthenticated callers before writes %#",
    async (current) => {
      const { database, update } = fixture();
      await expect(
        updateOwnPreferences(database, current, { locale: "ar" }, clock),
      ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
      expect(update).not.toHaveBeenCalled();
    },
  );
  test.each([
    { ...actor, active: false },
    { ...actor, id: "" },
    { ...actor, role: "invalid" } as unknown as Actor,
  ])("rejects invalid/inactive actors %#", async (current) => {
    const { database, update } = fixture();
    await expect(
      updateOwnPreferences(database, current, { locale: "ar" }, clock),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(update).not.toHaveBeenCalled();
  });
  test.each([
    {},
    null,
    { locale: "fr" },
    { theme: "dark" },
    { theme: "DARK", userId: "other-user" },
  ])("rejects invalid or targeted input %#", async (input) => {
    const { database, update } = fixture();
    await expect(
      updateOwnPreferences(database, actor, input, clock),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(update).not.toHaveBeenCalled();
  });
  test("does not write with an invalid clock", async () => {
    const { database, update } = fixture();
    await expect(
      updateOwnPreferences(
        database,
        actor,
        { theme: "DARK" },
        { now: () => new Date(NaN) },
      ),
    ).rejects.toThrow(RangeError);
    expect(update).not.toHaveBeenCalled();
  });
  test("reports an atomic active-state conflict without exposing database details", async () => {
    const { database, update } = fixture();
    update.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("private database details", {
        code: "P2025",
        clientVersion: "fixture",
      }),
    );
    await expect(
      updateOwnPreferences(database, actor, { theme: "DARK" }, clock),
    ).rejects.toMatchObject({ code: "CONFLICT", message: "CONFLICT" });
  });
  test("allows the API boundary to sanitize unexpected database failures", async () => {
    const { database, update } = fixture();
    const error = new Error("private connection details");
    update.mockRejectedValue(error);
    await expect(
      updateOwnPreferences(database, actor, { theme: "DARK" }, clock),
    ).rejects.toBe(error);
  });
});
