import { beforeEach, describe, expect, test, vi } from "vitest";
import { GET as teamGet } from "../../src/app/api/team/route";
import { GET as personGet } from "../../src/app/api/team/[userId]/route";
import { systemClock } from "../../src/lib/clock";
import {
  countTeamWork,
  isTeamTaskOverdue,
  sortTeamCards,
  teamStatsCapabilityHeader,
  type TeamCard,
} from "../../src/lib/team";
import type { SessionIdentity } from "../../src/server/auth/identity";
import { TaskError } from "../../src/server/services/task-transaction";
import type { getTeamPerson, listTeam } from "../../src/server/services/team";

const mocks = vi.hoisted(() => ({
  actor: vi.fn<() => Promise<SessionIdentity | null>>(),
  directory: vi.fn<typeof listTeam>(),
  person: vi.fn<typeof getTeamPerson>(),
}));
vi.mock("../../src/server/auth/auth", () => ({ getActor: mocks.actor }));
vi.mock("../../src/server/db", () => ({ db: {} }));
vi.mock("../../src/server/services/team", () => ({
  listTeam: mocks.directory,
  getTeamPerson: mocks.person,
}));

const today = "2026-10-28";
const now = new Date("2026-10-28T07:00:00.000Z");

test("counts only completed declared work today while retaining closed plan members", () => {
  const row = {
    status: "TODO",
    dueDate: today,
    dueTime: null,
    isBlocked: false,
    plannedDate: null,
    completedAt: null,
  } as const;
  expect(
    countTeamWork(
      [
        {
          ...row,
          plannedDate: today,
          status: "DONE",
          completedAt: new Date("2026-10-27T21:00:00.000Z"),
        },
        {
          ...row,
          plannedDate: today,
          status: "DONE",
          completedAt: new Date("2026-10-27T20:59:59.999Z"),
        },
        {
          ...row,
          plannedDate: today,
          status: "DROPPED",
          isBlocked: true,
          dueDate: "2026-10-27",
        },
        { ...row, status: "DONE", completedAt: now },
        { ...row, dueTime: "10:00", isBlocked: true },
        { ...row, dueTime: "09:59" },
        { ...row, status: "IN_REVIEW", dueDate: "2026-10-27", isBlocked: true },
      ],
      now,
    ),
  ).toEqual({ planned: 3, done: 1, blocked: 2, overdue: 2 });
});

test("counts a historical missed date without constructing a nonexistent Bahrain instant", () => {
  const task = {
    status: "TODO",
    dueTime: "00:00",
    isBlocked: false,
    plannedDate: null,
    completedAt: null,
  } as const;
  const late = { ...task, dueDate: "1920-01-01" };
  const later = { ...task, dueDate: "2026-10-29" };
  expect(countTeamWork([late, later], now).overdue).toBe(1);
  expect(isTeamTaskOverdue({ ...task, dueDate: null }, today, now)).toBe(false);
  expect(isTeamTaskOverdue({ ...late, status: "DONE" }, today, now)).toBe(
    false,
  );
});

test("sorts in the viewer locale and never treats hidden counts as ordering signals", () => {
  const card = (
    id: string,
    nameEn: string,
    nameAr: string | null,
    blocked: number | null,
  ): TeamCard => ({
    id,
    nameEn,
    nameAr,
    department: null,
    inProgress: [],
    counts:
      blocked === null ? null : { planned: 0, done: 0, overdue: 0, blocked },
  });
  const rows = [
    card("zed", "Zed", "أحمد", 1),
    card("sam", "Sam", "باسل", null),
    card("ana", "Ana", "زهراء", 0),
  ];
  const order = (locale: "en" | "ar", blockedFirst: boolean) =>
    sortTeamCards(rows, locale, blockedFirst).map(({ id }) => id);
  expect(order("en", false)).toEqual(["ana", "sam", "zed"]);
  expect(order("en", true)).toEqual(["zed", "ana", "sam"]);
  expect(order("ar", false)).toEqual(["zed", "sam", "ana"]);
  const colliding = [card("2", "Same", null, 0), card("1", "Same", null, 0)];
  expect(sortTeamCards(colliding, "ar", false).map(({ id }) => id)).toEqual([
    "1",
    "2",
  ]);
});

describe("Team read-only HTTP boundaries", () => {
  const actor: SessionIdentity = {
    id: "viewer",
    nameEn: "Staff",
    nameAr: null,
    email: "fixture@example.invalid",
    role: "MEMBER",
    active: true,
    locale: "en",
    theme: "SYSTEM",
  };
  const person = {
    id: "subject",
    nameEn: "Colleague",
    nameAr: null,
    department: null,
  };
  const context = { params: Promise.resolve({ userId: person.id }) };
  const request = (path: string) =>
    new Request(`http://localhost/api/team${path}`);
  const base = { actorId: actor.id, now: now.toISOString(), today };

  beforeEach(() => {
    mocks.actor.mockReset().mockResolvedValue(actor);
    mocks.directory.mockReset().mockResolvedValue({
      ...base,
      people: [{ ...person, counts: null, inProgress: [] }],
    });
    mocks.person.mockReset().mockResolvedValue({
      ...base,
      person,
      canReadStats: false,
      inProgress: [],
      todayTasks: [],
      weekTasks: [],
    });
  });

  test("passes only the authenticated actor, route target, and clock to scoped readers", async () => {
    const directory = await teamGet(request(""));
    const profile = await personGet(request("/subject"), context);
    for (const response of [directory, profile]) {
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect(mocks.directory).toHaveBeenCalledWith({}, actor, systemClock);
    expect(mocks.person).toHaveBeenCalledWith(
      {},
      actor,
      person.id,
      systemClock,
    );
    const profileData = await profile.json();
    expect(profileData).not.toHaveProperty("counts");
    expect(profileData).not.toHaveProperty("canReadStats");
  });

  test("sends the fresh stats capability only to clients that request it", async () => {
    const data = {
      ...base,
      person,
      canReadStats: true,
      inProgress: [],
      todayTasks: [],
      weekTasks: [],
    };
    mocks.person.mockResolvedValue(data);
    const legacy = await personGet(request("/subject"), context);
    expect(await legacy.json()).not.toHaveProperty("canReadStats");

    const current = new Request("http://localhost/api/team/subject", {
      headers: { [teamStatsCapabilityHeader]: "1" },
    });
    const response = await personGet(current, context);
    expect(await response.json()).toEqual(data);
  });

  test("requires auth, rejects private caller selectors, and maps missing profiles to opaque 404", async () => {
    expect((await teamGet(request("?actorId=administrator"))).status).toBe(400);
    expect(
      (await personGet(request("/subject?date=2026-01-01"), context)).status,
    ).toBe(400);
    expect(mocks.directory).not.toHaveBeenCalled();
    expect(mocks.person).not.toHaveBeenCalled();
    mocks.person.mockRejectedValueOnce(new TaskError("NOT_FOUND"));
    const response = await personGet(request("/subject"), context);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: { code: "NOT_FOUND", messageKey: "TaskErrors.notFound" },
    });
    mocks.actor.mockResolvedValue(null);
    expect((await teamGet(request(""))).status).toBe(401);
    expect((await personGet(request("/subject"), context)).status).toBe(401);
  });

  test("fails safely when a person result contains unrecognized personal fields or counts", async () => {
    const clean = {
      ...base,
      person,
      canReadStats: false,
      inProgress: [],
      todayTasks: [],
      weekTasks: [],
    };
    for (const unwanted of [
      {
        ...clean,
        person: { ...person, email: "private-staff@example.invalid" },
      },
      { ...clean, counts: { planned: 1, done: 0, blocked: 0, overdue: 0 } },
    ]) {
      mocks.person.mockResolvedValueOnce(unwanted);
      const response = await personGet(request("/subject"), context);
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({
        error: { code: "UNAVAILABLE", messageKey: "TaskErrors.unavailable" },
      });
    }
  });
});
