import { beforeEach, expect, test, vi } from "vitest";
import { GET } from "../../src/app/api/calendar/route";
import { taskCalendarActorHeader } from "../../src/lib/task-calendar";

const mocks = vi.hoisted(() => ({
  actor: vi.fn(),
  read: vi.fn(),
  database: {},
}));
vi.mock("../../src/server/auth/auth", () => ({ getActor: mocks.actor }));
vi.mock("../../src/server/services/task-calendar", () => ({
  readTaskCalendar: mocks.read,
}));
vi.mock("../../src/server/db", () => ({ db: mocks.database }));

const actor = { id: "calendar-owner" };
const response = {
  actorId: actor.id,
  today: "2026-10-28",
  month: "2027-01",
  holidays: [],
  tasks: [],
};

function request(query = "", actorId = actor.id) {
  return new Request(`http://localhost:3000/api/calendar${query}`, {
    headers: { [taskCalendarActorHeader]: actorId },
  });
}

beforeEach(() => {
  mocks.actor.mockReset().mockResolvedValue(actor);
  mocks.read.mockReset().mockResolvedValue(response);
});

test("returns the actor's month without caching and accepts a missing month", async () => {
  const loaded = await GET(request("?month=2027-01"));
  expect(loaded.status).toBe(200);
  expect(loaded.headers.get("cache-control")).toBe("no-store");
  expect(await loaded.json()).toEqual(response);
  expect(mocks.read).toHaveBeenLastCalledWith(
    mocks.database,
    actor,
    "2027-01",
    expect.objectContaining({ now: expect.any(Function) }),
  );
  expect((await GET(request())).status).toBe(200);
  expect(mocks.read).toHaveBeenLastCalledWith(
    mocks.database,
    actor,
    undefined,
    expect.objectContaining({ now: expect.any(Function) }),
  );
});

test("rejects missing or mismatched sessions and noncanonical query parameters before the calendar read", async () => {
  expect((await GET(request("", "another-viewer"))).status).toBe(403);
  expect((await GET(request("", ""))).status).toBe(403);
  for (const query of [
    "?month=2027-01&month=2027-02",
    "?month=2027-13",
    "?month=",
    "?ownerId=another-viewer",
  ]) {
    expect((await GET(request(query))).status).toBe(400);
  }
  mocks.actor.mockResolvedValue(null);
  expect((await GET(request())).status).toBe(401);
  expect(mocks.read).not.toHaveBeenCalled();
});
