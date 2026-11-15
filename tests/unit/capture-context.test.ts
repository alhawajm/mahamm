import { describe, expect, test, vi } from "vitest";
import type { Prisma } from "../../src/generated/prisma/client";
import {
  captureContextDtoSchema,
  type CaptureContextDto,
} from "../../src/lib/capture-context";
import { fixedClock } from "../../src/lib/clock";
import type { Actor } from "../../src/server/auth/permissions";
import {
  getCaptureContext,
  type CaptureContextDatabase,
} from "../../src/server/services/capture-context";

const now = new Date("2026-10-28T07:00:00.000Z");
const clock = fixedClock(now);
const actor: Actor = { id: "capture-actor", role: "MEMBER", active: true };
const dto: CaptureContextDto = {
  currentUserId: actor.id,
  now: now.toISOString(),
  today: "2026-10-28",
  users: [
    { id: actor.id, nameEn: "Ali", nameAr: "علي", workloadCount: 0 },
    { id: "colleague", nameEn: "Sara", nameAr: null, workloadCount: null },
  ],
  projects: [{ id: "project", name: "Launch", status: "ACTIVE" }],
  holidays: ["2026-12-16"],
  undoWindowSeconds: 5,
};
function mockedDatabase() {
  const users = dto.users.map(({ id, nameEn, nameAr }) => ({
    id,
    nameEn,
    nameAr,
  }));
  const transaction = {
    user: {
      findUnique: vi.fn<() => Promise<Actor | null>>().mockResolvedValue(actor),
      findMany: vi.fn().mockResolvedValue(users),
    },
    project: { findMany: vi.fn().mockResolvedValue(dto.projects) },
    holiday: {
      findMany: vi
        .fn()
        .mockResolvedValue([{ date: new Date("2026-12-16T00:00:00.000Z") }]),
    },
    setting: {
      findUnique: vi
        .fn<() => Promise<{ value: unknown } | null>>()
        .mockResolvedValue(null),
    },
    task: {
      findMany: vi
        .fn<
          (
            input: unknown,
          ) => Promise<
            { ownerId: string; dueDate: Date | null; dueTime: string | null }[]
          >
        >()
        .mockResolvedValue([]),
    },
  };
  const run = vi.fn(
    async (work: (value: Prisma.TransactionClient) => Promise<unknown>) =>
      work(transaction as unknown as Prisma.TransactionClient),
  );
  const database: CaptureContextDatabase = {
    $transaction: run as unknown as CaptureContextDatabase["$transaction"],
  };
  return { database, transaction, run };
}

describe("capture context DTO", () => {
  test("accepts minimal bilingual candidates and distinguishes zero from unavailable load", () => {
    expect(captureContextDtoSchema.parse(dto)).toEqual(dto);
    expect(dto.users.map(({ workloadCount }) => workloadCount)).toEqual([
      0,
      null,
    ]);
  });

  test("validates Bahrain's calendar day at the UTC midnight boundary", () => {
    expect(
      captureContextDtoSchema.safeParse({
        ...dto,
        now: "2026-10-27T21:00:00.000Z",
      }).success,
    ).toBe(true);
    expect(
      captureContextDtoSchema.safeParse({
        ...dto,
        now: "2026-10-27T20:59:59.999Z",
      }).success,
    ).toBe(false);
  });

  test.each([
    { today: "2026-02-30" },
    { today: "2026-1-01" },
    { today: "0000-01-01" },
    { now: "invalid" },
    { now: "0000-01-01T00:00:00.000Z" },
    { currentUserId: "missing-actor" },
    { currentUserId: "\u0000" },
    { users: [] },
    { users: [dto.users[0], dto.users[0]] },
    { projects: [dto.projects[0], dto.projects[0]] },
    { holidays: ["2026-12-16", "2026-12-16"] },
    { holidays: ["2026-02-29"] },
    { projects: [{ ...dto.projects[0], status: "ARCHIVED" }] },
  ])("rejects invalid or inconsistent context %#", (patch) => {
    expect(
      captureContextDtoSchema.safeParse({ ...dto, ...patch }).success,
    ).toBe(false);
  });

  test.each([-1, 1.5, Infinity, Number.NaN, Number.MAX_SAFE_INTEGER + 1])(
    "rejects an invalid numeric count or Undo interval %s",
    (number) => {
      expect(
        captureContextDtoSchema.safeParse({ ...dto, undoWindowSeconds: number })
          .success,
      ).toBe(false);
      expect(
        captureContextDtoSchema.safeParse({
          ...dto,
          users: [{ ...dto.users[0], workloadCount: number }],
        }).success,
      ).toBe(false);
    },
  );

  test.each([
    { tasks: [{ title: "must not escape" }] },
    { users: [{ ...dto.users[0], email: "fixture@example.invalid" }] },
    { users: [{ ...dto.users[0], role: "ADMIN" }] },
    { users: [{ ...dto.users[0], nameEn: "\u0000" }] },
    { projects: [{ ...dto.projects[0], description: "internal" }] },
  ])("strict output rejects unexpected/private fields %#", (patch) => {
    expect(
      captureContextDtoSchema.safeParse({ ...dto, ...patch }).success,
    ).toBe(false);
  });
});

describe("capture context service boundary", () => {
  test("returns an explicit clock, minimal candidates and a default five-second Undo", async () => {
    const { database, transaction, run } = mockedDatabase();
    expect(await getCaptureContext(database, actor, clock)).toEqual(dto);
    expect(run).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: "Serializable",
      timeout: 15_000,
    });
    expect(transaction.user.findMany).toHaveBeenCalledWith({
      where: { active: true },
      select: { id: true, nameEn: true, nameAr: true },
      orderBy: [{ nameEn: "asc" }, { id: "asc" }],
    });
    expect(transaction.project.findMany).toHaveBeenCalledWith({
      where: { status: "ACTIVE" },
      select: { id: true, name: true, status: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
  });

  test("fresh stored role controls the authorized task-query scope", async () => {
    const { database, transaction } = mockedDatabase();
    await getCaptureContext(database, { ...actor, role: "ADMIN" }, clock);
    expect(transaction.task.findMany).toHaveBeenLastCalledWith({
      where: {
        AND: [
          {
            OR: [{ isPrivate: false }, { isPrivate: true, ownerId: actor.id }],
          },
          {
            ownerId: { in: [actor.id] },
            acceptance: "ACCEPTED",
            status: { in: ["TODO", "IN_PROGRESS", "IN_REVIEW"] },
            OR: [
              {
                dueDate: {
                  gte: new Date("2026-10-25T00:00:00.000Z"),
                  lte: new Date("2026-10-29T00:00:00.000Z"),
                },
              },
              { dueDate: { lte: new Date("2026-10-28T00:00:00.000Z") } },
            ],
          },
        ],
      },
      select: { ownerId: true, dueDate: true, dueTime: true },
    });
    transaction.user.findUnique.mockResolvedValueOnce({
      ...actor,
      role: "MANAGER",
    });
    const elevated = await getCaptureContext(database, actor, clock);
    expect(elevated.users.map(({ workloadCount }) => workloadCount)).toEqual([
      0, 0,
    ]);
    expect(transaction.task.findMany.mock.lastCall?.[0]).toMatchObject({
      where: {
        AND: [expect.anything(), { ownerId: { in: [actor.id, "colleague"] } }],
      },
    });
  });

  test("on a weekend, exact deadlines are not overdue and the next work week still counts", async () => {
    const { database, transaction } = mockedDatabase();
    transaction.task.findMany.mockResolvedValue([
      {
        ownerId: actor.id,
        dueDate: new Date("2026-10-30T00:00:00.000Z"),
        dueTime: "10:00",
      },
      {
        ownerId: actor.id,
        dueDate: new Date("2026-10-30T00:00:00.000Z"),
        dueTime: "09:59",
      },
      {
        ownerId: actor.id,
        dueDate: new Date("2026-11-01T00:00:00.000Z"),
        dueTime: null,
      },
      {
        ownerId: actor.id,
        dueDate: new Date("2026-11-08T00:00:00.000Z"),
        dueTime: null,
      },
      { ownerId: actor.id, dueDate: null, dueTime: null },
    ]);
    const result = await getCaptureContext(
      database,
      actor,
      fixedClock(new Date("2026-10-30T07:00:00.000Z")),
    );
    expect(result.today).toBe("2026-10-30");
    expect(result.users[0].workloadCount).toBe(2);
  });

  test.each([0, 5, 30, 2_147_483])(
    "honors a validated Undo interval of %i seconds",
    async (value) => {
      const { database, transaction } = mockedDatabase();
      transaction.setting.findUnique.mockResolvedValue({ value });
      expect(
        (await getCaptureContext(database, actor, clock)).undoWindowSeconds,
      ).toBe(value);
    },
  );

  test.each([
    null,
    "5",
    {},
    [],
    true,
    -1,
    0.5,
    2_147_484,
    Number.MAX_SAFE_INTEGER + 1,
  ])("fails closed for invalid Undo setting %#", async (value) => {
    const { database, transaction } = mockedDatabase();
    transaction.setting.findUnique.mockResolvedValue({ value });
    await expect(
      getCaptureContext(database, actor, clock),
    ).rejects.toMatchObject({ code: "UNAVAILABLE", message: "UNAVAILABLE" });
    expect(transaction.task.findMany).not.toHaveBeenCalled();
  });

  test("anonymous, missing and inactive actors cannot obtain candidate data", async () => {
    const { database, transaction } = mockedDatabase();
    await expect(
      getCaptureContext(database, null, clock),
    ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    transaction.user.findUnique.mockResolvedValueOnce(null);
    await expect(
      getCaptureContext(database, actor, clock),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    transaction.user.findUnique.mockResolvedValueOnce({
      ...actor,
      active: false,
    });
    await expect(
      getCaptureContext(database, actor, clock),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(transaction.user.findMany).not.toHaveBeenCalled();
    expect(transaction.task.findMany).not.toHaveBeenCalled();
  });

  test("rejects an invalid injected clock without reading the database", async () => {
    const { database, run } = mockedDatabase();
    await expect(
      getCaptureContext(database, actor, { now: () => new Date("invalid") }),
    ).rejects.toThrow(RangeError);
    expect(run).not.toHaveBeenCalled();
  });
});
