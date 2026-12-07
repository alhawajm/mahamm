import type { Session } from "next-auth";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { GET } from "../../src/app/api/my-day/route";
import { systemClock } from "../../src/lib/clock";
import {
  groupMyDay,
  myDayDecisionRulesHeader,
  myDayDtoSchema,
  myDaySections,
  type MyDay,
  type MyDayTask,
} from "../../src/lib/my-day";
import type { getMyDay } from "../../src/server/services/my-day";

const route = vi.hoisted(() => ({
  auth: vi.fn<() => Promise<Session | null>>(),
  service: vi.fn<typeof getMyDay>(),
}));
vi.mock("../../src/server/auth/auth", () => ({ auth: route.auth }));
vi.mock("../../src/server/services/my-day", () => ({
  getMyDay: route.service,
}));
vi.mock("../../src/server/db", () => ({ db: {} }));

const today = "2026-10-28";
const now = "2026-10-28T07:00:00.000Z";
const self = { id: "self", nameEn: "Sara Ali", nameAr: "سارة علي" };
const colleague = { id: "colleague", nameEn: "Yousif Hasan", nameAr: null };

function row(id: string, fields: Partial<MyDayTask> = {}): MyDayTask {
  return {
    id,
    title: id,
    description: null,
    ownerId: self.id,
    requesterId: self.id,
    reviewerId: null,
    projectId: null,
    status: "TODO",
    priority: "NORMAL",
    dueDate: today,
    dueTime: null,
    plannedDate: null,
    isPrivate: false,
    isBlocked: false,
    blockedReason: null,
    rolloverCount: 0,
    completedAt: null,
    startedAt: null,
    lastActivityAt: now,
    createdAt: now,
    owner: self,
    project: null,
    checklist: { done: 0, total: 0 },
    canTransition: true,
    canReview: false,
    canSchedule: true,
    canHandOver: false,
    ...fields,
  };
}

function day(tasks: MyDayTask[], fields: Partial<MyDay> = {}): MyDay {
  return {
    actor: self,
    now,
    today,
    holidays: [],
    tasks,
    people: [self, colleague],
    inbox: [],
    ...fields,
  };
}

function sections(value: MyDay) {
  const groups = groupMyDay(value);
  return Object.fromEntries(
    myDaySections.map((section) => [
      section,
      groups[section].map(({ id }) => id),
    ]),
  );
}

describe("My Day sections", () => {
  test("review and overdue work take precedence over plans and work in progress", () => {
    const value = day([
      row("tomorrow", { dueDate: "2026-10-29" }),
      row("planned", { dueDate: "2027-01-14", plannedDate: today }),
      row("late-planned", { dueTime: "09:59", plannedDate: today }),
      row("late-working", { dueTime: "09:58", status: "IN_PROGRESS" }),
      row("due-now", { dueTime: "10:00" }),
      row("review-late", {
        status: "IN_REVIEW",
        reviewerId: self.id,
        dueTime: "09:40",
      }),
      row("review-requested", {
        status: "IN_REVIEW",
        reviewerId: self.id,
        ownerId: colleague.id,
      }),
      row("waiting", { ownerId: colleague.id }),
      row("past-plan", { dueDate: "2026-10-29", plannedDate: "2026-10-27" }),
      row("next-week", { dueDate: "2026-11-01" }),
      row("january", { dueDate: "2027-01-14" }),
      row("working-in-advance", {
        dueDate: "2027-01-14",
        status: "IN_PROGRESS",
      }),
      row("done", { status: "DONE", completedAt: now }),
    ]);
    expect(sections(value)).toEqual({
      review: ["review-late", "review-requested"],
      overdue: ["late-working", "late-planned"],
      today: ["working-in-advance", "due-now", "planned"],
      upcoming: ["past-plan", "tomorrow", "next-week", "january"],
      waiting: ["waiting"],
      done: ["done"],
    });
  });

  test("pins working tasks today and sorts work by deadline before urgency and stable ties", () => {
    expect(
      sections(
        day([
          row("urgent", { priority: "URGENT", dueTime: "14:00" }),
          row("ordinary", { dueTime: "14:00" }),
          row("b", { priority: "HIGH", dueTime: "15:00" }),
          row("a", { priority: "HIGH", dueTime: "15:00" }),
          row("earliest", { dueTime: "10:30" }),
          row("working", { status: "IN_PROGRESS", dueTime: "17:00" }),
          row("working-first", { status: "IN_PROGRESS", dueTime: "16:00" }),
          row("waiting-later", {
            ownerId: colleague.id,
            dueDate: "2026-11-03",
          }),
          row("waiting-first", {
            ownerId: colleague.id,
            dueDate: "2026-10-27",
          }),
        ]),
      ),
    ).toMatchObject({
      today: [
        "working-first",
        "working",
        "earliest",
        "urgent",
        "ordinary",
        "a",
        "b",
      ],
      waiting: ["waiting-first", "waiting-later"],
    });
  });

  test("keeps Bahrain today's owned completions and sorts newest first", () => {
    expect(
      sections(
        day([
          row("early", {
            status: "DONE",
            completedAt: "2026-10-27T21:00:00.000Z",
          }),
          row("latest", { status: "DONE", completedAt: now }),
          row("prior", {
            status: "DONE",
            completedAt: "2026-10-27T20:59:59.999Z",
          }),
          row("next", {
            status: "DONE",
            completedAt: "2026-10-28T21:00:00.000Z",
          }),
          row("away", {
            status: "DONE",
            completedAt: now,
            ownerId: colleague.id,
          }),
          row("dropped", { status: "DROPPED" }),
          row("no-completion", { status: "DONE" }),
        ]),
      ).done,
    ).toEqual(["latest", "early"]);
  });

  test("includes weekend due work today and shows later deadlines in order", () => {
    const friday = "2026-10-30";
    expect(
      sections(
        day(
          [
            row("today", { dueDate: friday }),
            row("sunday", { dueDate: "2026-11-01" }),
            row("thursday", { dueDate: "2026-11-05" }),
            row("next-friday", { dueDate: "2026-11-06" }),
          ],
          { today: friday, now: "2026-10-30T07:00:00.000Z" },
        ),
      ),
    ).toMatchObject({
      today: ["today"],
      upcoming: ["sunday", "thursday", "next-friday"],
    });
  });
});

test("My Day DTO rejects extra account and task internals and too many inbox rows", () => {
  const value = day([row("owned")]);
  expect(myDayDtoSchema.safeParse(value).success).toBe(true);
  expect(
    myDayDtoSchema.safeParse({ ...value, actor: { ...self, email: "hidden" } })
      .success,
  ).toBe(false);
  expect(
    myDayDtoSchema.safeParse({
      ...value,
      tasks: [{ ...row("owned"), searchText: "hidden" }],
    }).success,
  ).toBe(false);
  expect(
    myDayDtoSchema.safeParse({
      ...value,
      inbox: Array.from({ length: 4 }, (_, index) => ({
        id: `request-${index}`,
        title: "New request",
        requester: colleague,
        fromChairman: false,
      })),
    }).success,
  ).toBe(false);
});

describe("My Day HTTP boundary", () => {
  const session: Session = {
    user: {
      id: self.id,
      name: self.nameEn,
      nameAr: self.nameAr,
      email: "sara@example.invalid",
      role: "MEMBER",
      locale: "en",
      theme: "SYSTEM",
    },
    expires: now,
  };
  const request = (search = "") =>
    new Request(`http://localhost/api/my-day${search}`);

  beforeEach(() => {
    route.auth.mockReset().mockResolvedValue(session);
    route.service.mockReset().mockResolvedValue(day([row("owned")]));
  });

  test("returns a strict uncached result for the authenticated actor and system clock", async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(day([row("owned")]));
    expect(route.service).toHaveBeenCalledWith(
      {},
      { id: self.id },
      systemClock,
      false,
    );
  });

  test("offers decision rules only to clients that opt in", async () => {
    const currentDay = {
      ...day([row("owned")]),
      decisionRules: { rolloverCount: 3, overdueWorkingDays: 5 },
    };
    route.service.mockResolvedValue(currentDay);
    const response = await GET(
      new Request("http://localhost/api/my-day", {
        headers: { [myDayDecisionRulesHeader]: "1" },
      }),
    );
    expect(await response.json()).toEqual(currentDay);
    expect(route.service).toHaveBeenCalledWith(
      {},
      { id: self.id },
      systemClock,
      true,
    );
  });

  test("rejects caller selectors and anonymous requests before reading the day", async () => {
    const override = await GET(request("?actorId=colleague"));
    expect(override.status).toBe(400);
    expect(override.headers.get("cache-control")).toBe("no-store");
    route.auth.mockResolvedValue(null);
    const anonymous = await GET(request());
    expect(anonymous.status).toBe(401);
    expect(route.service).not.toHaveBeenCalled();
  });

  test("fails safely before returning unrecognized account fields", async () => {
    route.service.mockResolvedValue({
      ...day([]),
      actor: { ...self, ...session.user },
    });
    const response = await GET(request());
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      error: { code: "UNAVAILABLE", messageKey: "TaskErrors.unavailable" },
    });
  });
});
