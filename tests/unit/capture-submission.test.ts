import { describe, expect, test } from "vitest";
import {
  chooseCaptureReference,
  createCaptureDraft,
  editCaptureDraft,
  makeCaptureLiteral,
} from "../../src/lib/capture/draft";
import {
  prepareCaptureSubmission,
  type CaptureSubmissionDetails,
} from "../../src/lib/capture/submission";
import type { CaptureContext } from "../../src/lib/capture/types";

function context(patch: Partial<CaptureContext> = {}): CaptureContext {
  return {
    today: "2026-10-28",
    now: new Date("2026-10-28T07:00:00.000Z"),
    currentUserId: "me",
    users: [
      { id: "me", nameEn: "Mohamed Yusuf", nameAr: "محمد", active: true },
      { id: "sara", nameEn: "Sara Ahmed", nameAr: "سارة", active: true },
      { id: "ali", nameEn: "Ali Hassan", nameAr: "علي", active: true },
      { id: "inactive", nameEn: "Former Person", active: false },
    ],
    projects: [
      { id: "gala", name: "Gala 2026", status: "ACTIVE" },
      { id: "website", name: "Website Revamp", status: "ACTIVE" },
      { id: "archived", name: "Old Campaign", status: "ARCHIVED" },
    ],
    holidays: new Set(),
    locale: "en",
    ...patch,
  };
}

function prepare(
  input: string,
  details?: CaptureSubmissionDetails,
  ctx = context(),
) {
  return prepareCaptureSubmission(createCaptureDraft(input), ctx, details);
}

describe("capture submission defaults and payload boundary", () => {
  test("plain title gets self, requester and Thursday defaults without transport bookkeeping", () => {
    expect(prepare("Prepare agenda")).toEqual({
      ok: true,
      input: {
        title: "Prepare agenda",
        ownerId: "me",
        requesterId: "me",
        projectId: null,
        dueDate: "2026-10-29",
        dueTime: null,
        priority: "NORMAL",
        isPrivate: false,
        description: null,
        assignDirectly: false,
      },
    });
  });
  test.each(["", "   ", "\n\t "])(
    "blank raw capture %j is not a valid title",
    (input) => {
      expect(prepare(input)).toEqual({ ok: false, reason: "emptyTitle" });
    },
  );
  test("bilingual date/time/project/priority inference is kept in ordinary assignment input", () => {
    expect(
      prepare(
        "تصميم الدعوة @سارة #Gala الخميس الساعة 16:30 ! !!",
        undefined,
        context({ locale: "ar" }),
      ),
    ).toMatchObject({
      ok: true,
      input: {
        title: "تصميم الدعوة",
        ownerId: "sara",
        requesterId: "me",
        projectId: "gala",
        dueDate: "2026-10-29",
        dueTime: "16:30",
        priority: "URGENT",
        assignDirectly: false,
      },
    });
  });
  test("the golden lone exclamation remains a literal normal-priority task", () => {
    expect(prepare("!")).toMatchObject({
      ok: true,
      input: { title: "!", priority: "NORMAL" },
    });
  });
  test("other owners have no default date; explicit suggestions still survive", () => {
    expect(prepare("Prepare agenda @Sara")).toMatchObject({
      ok: true,
      input: { ownerId: "sara", dueDate: null, dueTime: null },
    });
    expect(prepare("Prepare agenda @Sara tomorrow")).toMatchObject({
      ok: true,
      input: { ownerId: "sara", dueDate: "2026-10-29" },
    });
  });
  test("changing selected owner recomputes the self-only default without replacing an explicit date", () => {
    const ctx = context();
    const self = createCaptureDraft("Prepare agenda");
    const other = chooseCaptureReference(self, "person", "sara", ctx);
    expect(prepareCaptureSubmission(other, ctx)).toMatchObject({
      ok: true,
      input: { ownerId: "sara", dueDate: null },
    });
    expect(
      prepareCaptureSubmission(
        chooseCaptureReference(other, "person", "me", ctx),
        ctx,
      ),
    ).toMatchObject({
      ok: true,
      input: { ownerId: "me", dueDate: "2026-10-29" },
    });
    const dated = chooseCaptureReference(
      createCaptureDraft("Prepare agenda today"),
      "person",
      "sara",
      ctx,
    );
    expect(prepareCaptureSubmission(dated, ctx)).toMatchObject({
      ok: true,
      input: { ownerId: "sara", dueDate: "2026-10-28" },
    });
  });
  test("an explicit project context is retained without inventing a title token", () => {
    expect(
      prepareCaptureSubmission(
        createCaptureDraft("Prepare agenda", { projectId: "gala" }),
        context(),
      ),
    ).toMatchObject({
      ok: true,
      input: { title: "Prepare agenda", projectId: "gala" },
    });
  });
  test("forged creator/status/id/direct-assignment details never enter the payload", () => {
    const extra = {
      creatorId: "ali",
      status: "DONE",
      id: "client-id",
      assignDirectly: true,
      isPrivate: false,
    };
    const result = prepare("Prepare agenda @Sara", extra);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.input).toMatchObject({
      ownerId: "sara",
      assignDirectly: false,
    });
    for (const key of [
      "creatorId",
      "status",
      "id",
      "choices",
      "literals",
      "acceptance",
    ])
      expect(result.input).not.toHaveProperty(key);
  });
});

describe("capture must resolve references before saving", () => {
  test.each([
    "Plan @Unknown",
    "Plan @Former",
    "Plan @Sara @Ali",
    "Plan #Missing",
    "Plan #Old_Campaign",
    "Plan #Gala #Website",
  ])("%s cannot fall back to self or the last match", (input) => {
    expect(prepare(input)).toEqual({ ok: false, reason: "unresolved" });
  });
  test("repeated references to the same entities are equivalent", () => {
    expect(prepare("Plan @Sara @Sara #Gala #Gala")).toMatchObject({
      ok: true,
      input: { title: "Plan", ownerId: "sara", projectId: "gala" },
    });
  });
  test("a chosen identifier resolves identical names without silently selecting the first", () => {
    const ctx = context({
      users: [
        ...context().users,
        { id: "sara-2", nameEn: "Sara Ahmed", active: true },
      ],
      projects: [
        ...context().projects,
        { id: "gala-2", name: "Gala 2026", status: "ACTIVE" },
      ],
    });
    let draft = createCaptureDraft("Plan @Sara #Gala");
    expect(prepareCaptureSubmission(draft, ctx)).toEqual({
      ok: false,
      reason: "unresolved",
    });
    draft = chooseCaptureReference(draft, "person", "sara-2", ctx);
    draft = chooseCaptureReference(draft, "project", "gala-2", ctx);
    expect(prepareCaptureSubmission(draft, ctx)).toMatchObject({
      ok: true,
      input: { ownerId: "sara-2", projectId: "gala-2" },
    });
  });
  test("a person selected explicitly can resolve competing or unknown source references", () => {
    const ctx = context();
    for (const input of ["Plan @Sara @Ali", "Plan @Unknown"]) {
      const chosen = chooseCaptureReference(
        createCaptureDraft(input),
        "person",
        "ali",
        ctx,
      );
      expect(prepareCaptureSubmission(chosen, ctx)).toMatchObject({
        ok: true,
        input: { title: "Plan", ownerId: "ali" },
      });
    }
  });
  test("stale active person, project and fallback identifiers require resolution", () => {
    const ctx = context();
    const person = chooseCaptureReference(
      createCaptureDraft("Plan @Sara"),
      "person",
      "sara",
      ctx,
    );
    const project = chooseCaptureReference(
      createCaptureDraft("Plan #Gala"),
      "project",
      "gala",
      ctx,
    );
    const inactive = context({
      users: ctx.users.map((user) => ({ ...user, active: user.id !== "sara" })),
    });
    const archived = context({
      projects: ctx.projects.map((item) => ({
        ...item,
        status: item.id === "gala" ? "ARCHIVED" : item.status,
      })),
    });
    expect(prepareCaptureSubmission(person, inactive)).toEqual({
      ok: false,
      reason: "unresolved",
    });
    expect(prepareCaptureSubmission(project, archived)).toEqual({
      ok: false,
      reason: "unresolved",
    });
    expect(
      prepareCaptureSubmission(
        createCaptureDraft("Plan", { projectId: "missing" }),
        ctx,
      ),
    ).toEqual({ ok: false, reason: "unresolved" });
    expect(
      prepareCaptureSubmission(
        createCaptureDraft("Plan"),
        context({ users: [] }),
      ),
    ).toEqual({ ok: false, reason: "unresolved" });
  });
  test("removing a guessed date keeps its literal title text and does not restore a pending owner's date", () => {
    const ctx = context();
    const literal = makeCaptureLiteral(
      createCaptureDraft("Prepare Thursday agenda"),
      "date",
      ctx,
    );
    const other = chooseCaptureReference(literal, "person", "sara", ctx);
    expect(prepareCaptureSubmission(other, ctx)).toMatchObject({
      ok: true,
      input: {
        title: "Prepare Thursday agenda",
        ownerId: "sara",
        dueDate: null,
      },
    });
  });
});

describe("capture progressive details and immutable submission", () => {
  test("an active third-party requester is allowed for private self-work", () => {
    expect(
      prepare("Prepare agenda", { requesterId: "sara", isPrivate: true }),
    ).toMatchObject({
      ok: true,
      input: { ownerId: "me", requesterId: "sara", isPrivate: true },
    });
  });
  test.each(["missing", "inactive"])(
    "unavailable requester %s fails without substitution",
    (requesterId) => {
      expect(prepare("Prepare agenda", { requesterId })).toEqual({
        ok: false,
        reason: "requesterUnavailable",
      });
    },
  );
  test("private assignment to another owner is rejected without changing either field", () => {
    expect(prepare("Prepare agenda @Sara", { isPrivate: true })).toEqual({
      ok: false,
      reason: "privateOwner",
    });
  });
  test("description whitespace is preserved while only an empty string becomes null", () => {
    expect(prepare("Plan", { description: "" })).toMatchObject({
      ok: true,
      input: { description: null },
    });
    expect(
      prepare("Plan", { description: " \n**keep this**\t " }),
    ).toMatchObject({
      ok: true,
      input: { description: " \n**keep this**\t " },
    });
  });
  test("schema validation snapshots the ordered checklist and later edits cannot mutate its payload", () => {
    const ctx = context();
    let draft = createCaptureDraft("Plan #Gala");
    const details = {
      description: "Original",
      checklist: [" First step ", "الخطوة الثانية", "First step"],
    };
    const prepared = prepareCaptureSubmission(draft, ctx, details);
    expect(prepared).toMatchObject({
      ok: true,
      input: {
        title: "Plan",
        description: "Original",
        checklist: ["First step", "الخطوة الثانية", "First step"],
      },
    });
    details.checklist[0] = "Changed";
    details.checklist.push("Added later");
    details.description = "New description";
    draft = editCaptureDraft(draft, "New task @Sara");
    expect(prepareCaptureSubmission(draft, ctx)).toMatchObject({
      ok: true,
      input: { title: "New task", ownerId: "sara" },
    });
    expect(prepared).toMatchObject({
      ok: true,
      input: {
        title: "Plan",
        ownerId: "me",
        projectId: "gala",
        description: "Original",
        checklist: ["First step", "الخطوة الثانية", "First step"],
      },
    });
  });
  test("an empty checklist is valid and stays detached", () => {
    const checklist: string[] = [];
    const result = prepare("Plan", { checklist });
    checklist.push("Later");
    expect(result).toMatchObject({ ok: true, input: { checklist: [] } });
  });
  test.each([
    { checklist: [""] },
    { checklist: [" \n "] },
    { checklist: ["invalid\u0000text"] },
    { checklist: "not-a-list" },
    { description: 42 },
    { description: "invalid\u0000text" },
    { isPrivate: "true" },
    { requesterId: " " },
  ])("invalid details %j cannot yield a transport payload", (details) => {
    expect(
      prepare("Plan", details as unknown as CaptureSubmissionDetails),
    ).toEqual({ ok: false, reason: "invalidDetails" });
  });
});
