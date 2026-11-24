import { beforeEach, expect, test, vi } from "vitest";
import { searchActorHeader } from "../../src/lib/search";

const mocks = vi.hoisted(() => ({ actor: vi.fn(), search: vi.fn() }));
vi.mock("../../src/server/auth/auth", () => ({ getActor: mocks.actor }));
vi.mock("../../src/server/db", () => ({ db: { fixture: true } }));
vi.mock("../../src/server/services/search", () => ({
  getSearchResults: mocks.search,
}));

import { GET } from "../../src/app/api/search/route";

const actor = { id: "test-member", role: "MEMBER", active: true };
const empty = { tasks: [], projects: [], people: [] };

function request(query = "", expectedActor = actor.id) {
  return new Request(`https://mahamm.example.invalid/api/search${query}`, {
    headers: { [searchActorHeader]: expectedActor },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.actor.mockResolvedValue(actor);
  mocks.search.mockResolvedValue(empty);
});

test("returns a strict uncached result for a query and for an empty palette", async () => {
  const response = await GET(request(`?q=${encodeURIComponent(" سَارَة ")}`));
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual(empty);
  expect(mocks.search).toHaveBeenLastCalledWith({ fixture: true }, actor, {
    query: "سَارَة",
  });
  expect((await GET(request())).status).toBe(200);
  expect(mocks.search).toHaveBeenLastCalledWith({ fixture: true }, actor, {
    query: "",
  });
});

test("passes bounded typed recents in request order", async () => {
  expect((await GET(request("?recent=taskfirst%3Aignored"))).status).toBe(400);
  const response = await GET(
    request(
      "?recent=person%3Asara&recent=task%3Aone&recent=project%3Aarchived",
    ),
  );
  expect(response.status).toBe(200);
  expect(mocks.search).toHaveBeenCalledExactlyOnceWith(
    { fixture: true },
    actor,
    {
      recent: [
        { kind: "person", id: "sara" },
        { kind: "task", id: "one" },
        { kind: "project", id: "archived" },
      ],
    },
  );
});

test.each([
  "?q=a&q=b",
  "?q=sara&recent=task%3Aone",
  "?recent=task",
  "?recent=task%3A",
  "?recent=task%3Aslash%2Fid",
  `?recent=task%3A${"x".repeat(129)}`,
  "?actorId=someone-else",
  "?q=%00",
  `?q=${"x".repeat(101)}`,
  "?" +
    Array.from({ length: 7 }, (_, index) => `recent=task%3A${index}`).join("&"),
])("rejects invalid search selectors %s", async (query) => {
  const response = await GET(request(query));
  expect(response.status).toBe(400);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(mocks.search).not.toHaveBeenCalled();
});

test("does not evaluate a stale actor or an unauthenticated request", async () => {
  expect((await GET(request("?q=sara", "other-user"))).status).toBe(403);
  mocks.actor.mockResolvedValue(null);
  expect((await GET(request("?q=sara"))).status).toBe(401);
  expect(mocks.search).not.toHaveBeenCalled();
});
