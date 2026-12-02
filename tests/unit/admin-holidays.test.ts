import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  DELETE,
  GET,
  PATCH,
  POST,
} from "../../src/app/api/admin/settings/holidays/route";
import {
  adminHolidayInputSchema,
  adminHolidayUpdateSchema,
} from "../../src/lib/admin-holidays";
import { adminSettingsActorHeader } from "../../src/lib/admin-settings";
import type { SessionIdentity } from "../../src/server/auth/identity";
import type {
  createAdminHoliday,
  deleteAdminHoliday,
  getAdminHolidays,
  updateAdminHoliday,
} from "../../src/server/services/admin-holidays";
import { TaskError } from "../../src/server/services/task-transaction";

const mocks = vi.hoisted(() => ({
  actor: vi.fn<() => Promise<SessionIdentity | null>>(),
  read: vi.fn<typeof getAdminHolidays>(),
  create: vi.fn<typeof createAdminHoliday>(),
  update: vi.fn<typeof updateAdminHoliday>(),
  remove: vi.fn<typeof deleteAdminHoliday>(),
  databaseAccess: vi.fn(),
}));
vi.mock("../../src/server/auth/auth", () => ({ getActor: mocks.actor }));
vi.mock("../../src/server/services/admin-holidays", () => ({
  getAdminHolidays: mocks.read,
  createAdminHoliday: mocks.create,
  updateAdminHoliday: mocks.update,
  deleteAdminHoliday: mocks.remove,
}));
vi.mock("../../src/server/db", () => ({
  get db() {
    mocks.databaseAccess();
    return {};
  },
}));

const actor: SessionIdentity = {
  id: "holiday-admin",
  email: "admin@example.invalid",
  nameEn: "Fixture admin",
  nameAr: null,
  role: "ADMIN",
  active: true,
  locale: "en",
  theme: "DARK",
};
const row = {
  date: "2028-02-29",
  nameEn: "Public holiday",
  nameAr: "عطلة رسمية",
};
const updated = { ...row, date: "2028-03-02" };
const update = { previous: row, updated };
const endpoint = "http://localhost:3000/api/admin/settings/holidays";
function request(
  method: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  return new Request(endpoint, {
    method,
    headers: {
      origin: "http://localhost:3000",
      "content-type": "application/json",
      [adminSettingsActorHeader]: actor.id,
      ...headers,
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
}

beforeEach(() => {
  vi.stubEnv("AUTH_URL", "http://localhost:3000");
  mocks.actor.mockReset().mockResolvedValue(actor);
  mocks.read.mockReset().mockResolvedValue({ holidays: [row] });
  mocks.create.mockReset().mockResolvedValue({ holidays: [row] });
  mocks.update.mockReset().mockResolvedValue({ holidays: [updated] });
  mocks.remove.mockReset().mockResolvedValue({ holidays: [] });
  mocks.databaseAccess.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

test("validates Gregorian dates and both names, preserving exact previous names", () => {
  expect(
    adminHolidayInputSchema.parse({ ...row, nameEn: " Public holiday " }),
  ).toEqual(row);
  expect(
    adminHolidayUpdateSchema.parse({
      previous: { ...row, nameEn: " Old holiday " },
      updated,
    }).previous.nameEn,
  ).toBe(" Old holiday ");
  for (const bad of [
    { ...row, date: "2027-02-29" },
    { ...row, nameEn: "   " },
    { ...row, nameAr: "عطلة\u0000" },
    { ...row, nameEn: "a".repeat(101) },
    { ...row, overwrite: true },
  ])
    expect(adminHolidayInputSchema.safeParse(bad).success).toBe(false);
});

test("uses the session administrator, returns uncached DTOs, and forwards exact snapshots", async () => {
  for (const [response, status, holidays] of [
    [await GET(request("GET")), 200, [row]],
    [await POST(request("POST", row)), 201, [row]],
    [await PATCH(request("PATCH", update)), 200, [updated]],
    [await DELETE(request("DELETE", row)), 200, []],
  ] as const) {
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ holidays });
  }
  expect(mocks.read).toHaveBeenCalledWith({}, actor);
  expect(mocks.create).toHaveBeenCalledWith({}, actor, row);
  expect(mocks.update).toHaveBeenCalledWith({}, actor, update);
  expect(mocks.remove).toHaveBeenCalledWith({}, actor, row);
});

test("denies wrong-origin and wrong-account requests before database access", async () => {
  expect(
    (
      await DELETE(
        request("DELETE", row, { origin: "https://example.invalid" }),
      )
    ).status,
  ).toBe(403);
  expect(mocks.actor).not.toHaveBeenCalled();
  expect(
    (
      await PATCH(
        request("PATCH", update, { [adminSettingsActorHeader]: "stale-admin" }),
      )
    ).status,
  ).toBe(403);
  expect((await DELETE(request("DELETE", { date: row.date }))).status).toBe(
    400,
  );
  mocks.actor.mockResolvedValueOnce({ ...actor, role: "MANAGER" });
  expect((await GET(request("GET"))).status).toBe(403);
  expect(mocks.databaseAccess).not.toHaveBeenCalled();
});

test("reports stale or occupied dates without exposing database details", async () => {
  mocks.update.mockRejectedValueOnce(new TaskError("CONFLICT"));
  const response = await PATCH(request("PATCH", update));
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({
    error: { code: "CONFLICT", messageKey: "TaskErrors.conflict" },
  });
});
