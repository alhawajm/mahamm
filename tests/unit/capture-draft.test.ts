import { describe, expect, test } from "vitest";
import { parseCapture } from "../../src/lib/capture";
import {
  chooseCaptureReference,
  createCaptureDraft,
  deriveCaptureDraft,
  editCaptureDraft,
  hasCaptureDraft,
  makeCaptureLiteral,
  setCaptureDraftDate,
  type CaptureDraft,
} from "../../src/lib/capture/draft";
import type { CaptureContext } from "../../src/lib/capture/types";

function context(patch: Partial<CaptureContext> = {}): CaptureContext {
  return {
    today: "2026-10-28",
    now: new Date("2026-10-28T07:00:00.000Z"),
    currentUserId: "me",
    locale: "en",
    holidays: new Set(),
    users: [
      { id: "me", nameEn: "Ali Hassan", nameAr: "علي" },
      { id: "sara-one", nameEn: "Sara Ahmed", nameAr: "سارة أحمد" },
      { id: "sara-two", nameEn: "Sara Ahmed", nameAr: "سارة أحمد" },
      { id: "hassan", nameEn: "Hassan", nameAr: "حسن" },
      { id: "inactive", nameEn: "Former Person", active: false },
    ],
    projects: [
      { id: "gala-one", name: "Gala 2026", status: "ACTIVE" },
      { id: "gala-two", name: "Gala 2026", status: "ACTIVE" },
      { id: "website", name: "Website", status: "ACTIVE" },
      { id: "archived", name: "Old Campaign", status: "ARCHIVED" },
    ],
    ...patch,
  };
}
const ctx = context();
function derive(draft: CaptureDraft, supplied = ctx) {
  return deriveCaptureDraft(draft, supplied);
}
function chosen(input: string) {
  return chooseCaptureReference(
    chooseCaptureReference(
      createCaptureDraft(input),
      "person",
      "sara-two",
      ctx,
    ),
    "project",
    "gala-two",
    ctx,
  );
}

describe("capture drafts retain parser semantics until the user intervenes", () => {
  test("preserves raw mixed-script input and exact source spans", () => {
    const input = "  😀 تَجهيز الرعاة @علي #Website غداً !!  ";
    const draft = createCaptureDraft(input);
    const result = derive(draft);
    expect(draft.input).toBe(input);
    expect(result).toMatchObject({
      title: "😀 تَجهيز الرعاة",
      ownerId: "me",
      projectId: "website",
      dueDate: "2026-10-29",
      priority: "URGENT",
      needsResolution: false,
      selectionIssues: [],
    });
    for (const token of result.tokens)
      expect(input.slice(token.start, token.end)).toBe(token.text);
  });

  test.each([
    "Prepare report tomorrow !",
    "Call @Hassan 4pm",
    "@Hassan #Website !",
    "Draft @Sara @Hassan #Gala #Missing",
    "😀 تَجهيز @علي #Website الجمعة الساعة ٤ !!",
    "Thursday event planning tomorrow",
    "See https://example.com/#Gala?due=tomorrow!",
    "!",
    "",
    "   ",
  ])("bare draft matches the existing parser for %s", (input) => {
    const supplied = context({ holidays: new Set(["2026-10-30"]) });
    const { selectionIssues, ...result } = derive(
      createCaptureDraft(input),
      supplied,
    );
    expect(result).toEqual(parseCapture(input, supplied));
    expect(selectionIssues).toEqual([]);
  });

  test("manual owner changes recalculate implicit dates without source tokens", () => {
    const input = "Prepare agenda";
    const self = createCaptureDraft(input);
    expect(derive(self)).toMatchObject({
      ownerId: "me",
      dueDate: "2026-10-29",
      tokens: [],
    });
    const requested = chooseCaptureReference(self, "person", "hassan", ctx);
    expect(derive(requested)).toMatchObject({
      ownerId: "hassan",
      tokens: [],
      needsResolution: false,
    });
    expect(derive(requested).dueDate).toBeUndefined();
    const mineAgain = chooseCaptureReference(requested, "person", "me", ctx);
    expect(derive(mineAgain).dueDate).toBe("2026-10-29");
    expect(mineAgain.input).toBe(input);
  });

  test("a picked date overrides the typed date without changing title or time", () => {
    const source = createCaptureDraft("Call tomorrow 4pm");
    const chosenDate = "2026-10-30";
    const holiday = context({ holidays: new Set([chosenDate]) });
    const selected = setCaptureDraftDate(source, chosenDate);
    expect(selected.input).toBe(source.input);
    const edited = editCaptureDraft(selected, "Call Sarah tomorrow 4pm");
    expect(derive(edited, holiday)).toMatchObject({
      title: "Call Sarah",
      dueDate: chosenDate,
      dueTime: "16:00",
      warnings: [
        { code: "weekend", date: chosenDate },
        { code: "holiday", date: chosenDate },
      ],
    });
    const cleared = setCaptureDraftDate(edited);
    expect(cleared).not.toHaveProperty("dueDateOverride");
    expect(derive(cleared, holiday)).toMatchObject({
      title: "Call Sarah",
      dueDate: "2026-10-29",
      dueTime: "16:00",
      warnings: [],
    });
  });

  test("a date alone keeps the draft active until cleared", () => {
    const draft = createCaptureDraft();
    expect(hasCaptureDraft(draft)).toBe(false);
    expect(() => setCaptureDraftDate(draft, "2027-02-29")).toThrow();
    const selected = setCaptureDraftDate(draft, "2027-01-12");
    expect(hasCaptureDraft(selected)).toBe(true);
    expect(derive(selected).dueDate).toBe("2027-01-12");
    expect(setCaptureDraftDate(selected, "2027-01-12")).toBe(selected);
    expect(setCaptureDraftDate(selected)).toEqual(draft);
    expect(derive(setCaptureDraftDate(selected)).dueDate).toBe("2026-10-29");
  });

  test("an explicit date, time and warnings survive owner changes", () => {
    const holiday = context({ holidays: new Set(["2026-10-30"]) });
    const draft = chooseCaptureReference(
      createCaptureDraft("Call Friday 4pm"),
      "person",
      "hassan",
      holiday,
    );
    expect(derive(draft, holiday)).toMatchObject({
      title: "Call",
      ownerId: "hassan",
      dueDate: "2026-10-30",
      dueTime: "16:00",
      warnings: [
        { code: "weekend", date: "2026-10-30" },
        { code: "holiday", date: "2026-10-30" },
      ],
    });
  });
});

describe("explicit IDs resolve a complete reference group", () => {
  test("duplicate full display names resolve through IDs without rewriting text", () => {
    const input = "Ask @Sara Ahmed about #Gala 2026";
    expect(derive(createCaptureDraft(input)).needsResolution).toBe(true);
    const draft = chosen(input);
    expect(draft.input).toBe(input);
    expect(derive(draft)).toMatchObject({
      title: "Ask about",
      ownerId: "sara-two",
      projectId: "gala-two",
      needsResolution: false,
      selectionIssues: [],
    });
    expect(derive(draft).dueDate).toBeUndefined();
  });

  test("unknown and multiple references remain title text until explicitly chosen", () => {
    const input = "Discuss @Unknown @Ali #Missing #Website tomorrow !";
    expect(derive(createCaptureDraft(input))).toMatchObject({
      title: "Discuss @Unknown @Ali #Missing #Website",
      needsResolution: true,
    });
    const draft = chosen(input);
    const result = derive(draft);
    expect(result).toMatchObject({
      title: "Discuss",
      ownerId: "sara-two",
      projectId: "gala-two",
      dueDate: "2026-10-29",
      priority: "HIGH",
      needsResolution: false,
    });
    expect(result.tokens.filter((token) => token.kind === "person")).toEqual([
      expect.objectContaining({
        status: "resolved",
        value: "sara-two",
        removed: true,
      }),
      expect.objectContaining({
        status: "resolved",
        value: "sara-two",
        removed: true,
      }),
    ]);
    expect(
      result.tokens.filter((token) => token.kind === "project"),
    ).toHaveLength(2);
    expect(draft.input).toBe(input);
  });

  test.each([
    ["person", "missing"],
    ["person", "inactive"],
    ["project", "missing"],
    ["project", "archived"],
  ] as const)("rejects unavailable %s choice %s", (kind, id) => {
    const draft = createCaptureDraft("Private synthetic input");
    expect(() => chooseCaptureReference(draft, kind, id, ctx)).toThrow(
      RangeError,
    );
    expect(draft.choices).toEqual({});
  });

  test("a chosen person becoming inactive blocks saving instead of silently switching IDs", () => {
    const draft = chooseCaptureReference(
      createCaptureDraft("Ask @Sara"),
      "person",
      "sara-two",
      ctx,
    );
    const stale = context({
      users: ctx.users.map((user) =>
        user.id === "sara-two" ? { ...user, active: false } : user,
      ),
    });
    expect(derive(draft, stale)).toMatchObject({
      needsResolution: true,
      selectionIssues: [
        { kind: "person", id: "sara-two", reason: "unavailable" },
      ],
    });
  });

  test("an archived or missing chosen project blocks saving", () => {
    const draft = chooseCaptureReference(
      createCaptureDraft("Prepare #Gala"),
      "project",
      "gala-two",
      ctx,
    );
    for (const projects of [
      ctx.projects.filter((project) => project.id !== "gala-two"),
      ctx.projects.map((project) =>
        project.id === "gala-two"
          ? { ...project, status: "ARCHIVED" as const }
          : project,
      ),
    ]) {
      expect(derive(draft, context({ projects }))).toMatchObject({
        needsResolution: true,
        selectionIssues: [
          { kind: "project", id: "gala-two", reason: "unavailable" },
        ],
      });
    }
  });

  test("adding another reference cannot silently reuse the previous group choice", () => {
    const original = chooseCaptureReference(
      createCaptureDraft("Ask @Sara"),
      "person",
      "sara-two",
      ctx,
    );
    const changed = editCaptureDraft(original, "Ask @Sara and @Hassan");
    expect(derive(changed)).toMatchObject({
      needsResolution: true,
      selectionIssues: [{ kind: "person", id: "sara-two", reason: "changed" }],
    });
    expect(
      derive(chooseCaptureReference(changed, "person", "hassan", ctx)),
    ).toMatchObject({
      ownerId: "hassan",
      title: "Ask and",
      needsResolution: false,
    });
  });

  test.each([
    ["person", "Plan @Ali", "Plan @Ali @Ali", "me"],
    ["person", "Plan @Ali", "Plan @Ali @علي", "me"],
    ["person", "Plan @Ali", "Plan @Ali Hassan", "me"],
    ["project", "Plan #Website", "Plan #Website #Website", "website"],
  ] as const)(
    "equivalent appended %s references keep the chosen ID",
    (kind, input, nextInput, id) => {
      const draft = chooseCaptureReference(
        createCaptureDraft(input),
        kind,
        id,
        ctx,
      );
      const result = derive(editCaptureDraft(draft, nextInput));
      expect(result).toMatchObject({
        title: "Plan",
        needsResolution: false,
        selectionIssues: [],
      });
      expect(kind === "person" ? result.ownerId : result.projectId).toBe(id);
    },
  );

  test("a manual choice accepts a new uniquely equivalent reference, but not an ambiguous one", () => {
    const manual = chooseCaptureReference(
      createCaptureDraft("Plan"),
      "person",
      "me",
      ctx,
    );
    expect(derive(editCaptureDraft(manual, "Plan @Ali"))).toMatchObject({
      ownerId: "me",
      needsResolution: false,
      title: "Plan",
    });
    const ambiguous = chooseCaptureReference(
      createCaptureDraft("Plan @Sara"),
      "person",
      "sara-two",
      ctx,
    );
    expect(
      derive(editCaptureDraft(ambiguous, "Plan @Sara @Sara")),
    ).toMatchObject({
      needsResolution: true,
      selectionIssues: [{ kind: "person", id: "sara-two", reason: "changed" }],
    });
  });
});

describe("chip removal makes source words literal", () => {
  test("all repeated aliases stay literal until a fresh explicit choice", () => {
    const input = "Prepare @Ali @علي #Website";
    const literal = makeCaptureLiteral(
      createCaptureDraft(input),
      "person",
      ctx,
    );
    expect(derive(literal)).toMatchObject({
      title: "Prepare @Ali @علي",
      ownerId: "me",
      projectId: "website",
      dueDate: "2026-10-29",
      needsResolution: false,
    });
    expect(
      derive(literal).tokens.some((token) => token.kind === "person"),
    ).toBe(false);
    expect(
      derive(chooseCaptureReference(literal, "person", "hassan", ctx)),
    ).toMatchObject({
      title: "Prepare",
      ownerId: "hassan",
      projectId: "website",
      needsResolution: false,
    });
    expect(literal.input).toBe(input);
  });

  test("unresolved project groups can become title text without forcing a choice", () => {
    const input = "Prepare #Gala #Missing";
    const literal = makeCaptureLiteral(
      createCaptureDraft(input),
      "project",
      ctx,
    );
    expect(derive(literal)).toMatchObject({
      title: input,
      needsResolution: false,
      tokens: [],
    });
    expect(derive(literal).projectId).toBeUndefined();
  });

  test("removing priority restores every marker, including trailing punctuation", () => {
    const input = "Ship ! !!";
    expect(derive(createCaptureDraft(input)).priority).toBe("URGENT");
    const literal = makeCaptureLiteral(
      createCaptureDraft(input),
      "priority",
      ctx,
    );
    expect(derive(literal)).toMatchObject({
      title: input,
      priority: "NORMAL",
      tokens: [],
    });
    expect(literal.input).toBe(input);
  });

  test("removing the last date does not promote an earlier title word into a date", () => {
    const input = "Friday event planning tomorrow";
    const literal = makeCaptureLiteral(createCaptureDraft(input), "date", ctx);
    expect(derive(literal)).toMatchObject({
      title: input,
      ownerId: "me",
      dueDate: "2026-10-29",
      warnings: [],
      tokens: [],
    });
  });

  test("a request has no date after its date group is made literal", () => {
    const input = "Call @Hassan Friday tomorrow";
    const literal = makeCaptureLiteral(createCaptureDraft(input), "date", ctx);
    expect(derive(literal)).toMatchObject({
      title: "Call Friday tomorrow",
      ownerId: "hassan",
    });
    expect(derive(literal).dueDate).toBeUndefined();
  });

  test("a retained future time recomputes today after date removal", () => {
    const input = "Call Friday tomorrow 4pm";
    const literal = makeCaptureLiteral(createCaptureDraft(input), "date", ctx);
    expect(derive(literal)).toMatchObject({
      title: "Call Friday tomorrow",
      dueDate: "2026-10-28",
      dueTime: "16:00",
      warnings: [],
    });
    expect(derive(literal).tokens.map((token) => token.kind)).toEqual(["time"]);
  });

  test("a retained past time skips weekends and holidays after date removal", () => {
    const late = context({
      today: "2026-10-29",
      now: new Date("2026-10-29T14:00:00.000Z"),
      holidays: new Set(["2026-11-01"]),
    });
    const literal = makeCaptureLiteral(
      createCaptureDraft("Call 15/12 4pm"),
      "date",
      late,
    );
    expect(derive(literal, late)).toMatchObject({
      title: "Call 15/12",
      dueDate: "2026-11-02",
      dueTime: "16:00",
      warnings: [],
    });
  });

  test("date removal retains an explicit time followed by meaningful title text", () => {
    const literal = makeCaptureLiteral(
      createCaptureDraft("Call tomorrow 4pm details"),
      "date",
      ctx,
    );
    expect(derive(literal)).toMatchObject({
      title: "Call tomorrow details",
      dueDate: "2026-10-28",
      dueTime: "16:00",
    });
  });

  test("person removal retains a date-adjacent time across the now-literal name", () => {
    const literal = makeCaptureLiteral(
      createCaptureDraft("Call tomorrow @Hassan 4pm details"),
      "person",
      ctx,
    );
    expect(derive(literal)).toMatchObject({
      title: "Call @Hassan details",
      ownerId: "me",
      dueDate: "2026-10-29",
      dueTime: "16:00",
    });
  });

  test("Arabic date removal keeps diacritics and UTF-16 time spans intact", () => {
    const input = "😀 تَجهيز غداً الساعة ٤";
    const literal = makeCaptureLiteral(createCaptureDraft(input), "date", ctx);
    const result = derive(literal);
    expect(result).toMatchObject({
      title: "😀 تَجهيز غداً",
      dueDate: "2026-10-28",
      dueTime: "16:00",
    });
    expect(result.tokens.map((token) => token.text)).toEqual(["الساعة ٤"]);
    expect(literal.input).toBe(input);
  });

  test("date-like project names and URL contents are not literal date bindings", () => {
    const supplied = context({
      projects: [...ctx.projects, { id: "friday", name: "Friday" }],
    });
    const input = "Call #Friday https://example.com/today tomorrow 4pm";
    const literal = makeCaptureLiteral(
      createCaptureDraft(input),
      "date",
      supplied,
    );
    expect(literal.literals.map((anchor) => anchor.text)).toEqual(["tomorrow"]);
    expect(derive(literal, supplied)).toMatchObject({
      title: "Call https://example.com/today tomorrow",
      projectId: "friday",
      dueDate: "2026-10-28",
      dueTime: "16:00",
    });
  });

  test("making a person literal does not replace a time-only deadline with end-of-week", () => {
    const literal = makeCaptureLiteral(
      createCaptureDraft("Call @Hassan 4pm"),
      "person",
      ctx,
    );
    expect(derive(literal)).toMatchObject({
      title: "Call @Hassan",
      ownerId: "me",
      dueDate: "2026-10-28",
      dueTime: "16:00",
    });
  });

  test("removing the last eligible time does not promote an earlier time", () => {
    const literal = makeCaptureLiteral(
      createCaptureDraft("Call tomorrow 9am and 4pm"),
      "time",
      ctx,
    );
    expect(derive(literal)).toMatchObject({
      title: "Call 9am and 4pm",
      dueDate: "2026-10-29",
    });
    expect(derive(literal).dueTime).toBeUndefined();
  });

  test("literal priority punctuation does not disturb a URL", () => {
    const input = "See https://example.com/#Gala?date=tomorrow/ !!";
    expect(
      derive(makeCaptureLiteral(createCaptureDraft(input), "priority", ctx))
        .title,
    ).toBe(input);
  });
});

describe("draft bindings follow conservative UTF-16 edits", () => {
  test("edits outside references preserve choices and exact Arabic/emoji source text", () => {
    const original = chosen("Draft @سَـارة #Gala tomorrow");
    const updated = editCaptureDraft(
      original,
      "😀 تَجهيز Draft @سَـارة #Gala tomorrow",
    );
    const appended = editCaptureDraft(updated, `${updated.input} for sponsors`);
    expect(derive(appended)).toMatchObject({
      title: "😀 تَجهيز Draft for sponsors",
      ownerId: "sara-two",
      projectId: "gala-two",
      needsResolution: false,
    });
    for (const choice of Object.values(appended.choices))
      for (const anchor of choice.anchors)
        expect(appended.input.slice(anchor.start, anchor.end)).toBe(
          anchor.text,
        );
    expect(original.input).toBe("Draft @سَـارة #Gala tomorrow");
  });

  test("editing one group clears only its choice and remaps the other group", () => {
    const updated = editCaptureDraft(
      chosen("Draft @Sara #Gala tomorrow"),
      "Draft @Hassan #Gala tomorrow",
    );
    expect(updated.choices.person).toBeUndefined();
    expect(updated.choices.project?.id).toBe("gala-two");
    expect(derive(updated)).toMatchObject({
      ownerId: "hassan",
      projectId: "gala-two",
      dueDate: "2026-10-29",
      needsResolution: false,
    });
  });

  test("changing Arabic marks inside a reference invalidates its ID choice", () => {
    const updated = editCaptureDraft(
      chosen("Draft @سَـارة #Gala"),
      "Draft @سارة #Gala",
    );
    expect(updated.choices.person).toBeUndefined();
    expect(updated.choices.project?.id).toBe("gala-two");
    expect(derive(updated).needsResolution).toBe(true);
  });

  test("replacing an emoji cannot split or lose an unrelated reference anchor", () => {
    const original = chosen("😀 @Sara #Gala");
    const updated = editCaptureDraft(original, "😃 @Sara #Gala");
    expect(updated.input).toBe("😃 @Sara #Gala");
    expect(derive(updated)).toMatchObject({
      title: "😃",
      ownerId: "sara-two",
      projectId: "gala-two",
      needsResolution: false,
    });
  });

  test("editing one literal date preserves other literal dates instead of promoting them", () => {
    const original = makeCaptureLiteral(
      createCaptureDraft("Discuss Friday tomorrow @Hassan"),
      "date",
      ctx,
    );
    const updated = editCaptureDraft(original, "Discuss Friday today @Hassan");
    expect(derive(updated)).toMatchObject({
      title: "Discuss Friday",
      dueDate: "2026-10-28",
      ownerId: "hassan",
    });
    expect(
      derive(updated)
        .tokens.filter((token) => token.kind === "date")
        .map((token) => token.text),
    ).toEqual(["today"]);
  });

  test("source verification blocks a stale sidecar supplied with different raw text", () => {
    const original = chosen("Draft @Sara #Gala");
    const stale = { ...original, input: "Draft @Huda #Gala" };
    expect(derive(stale)).toMatchObject({
      needsResolution: true,
      selectionIssues: [{ kind: "person", id: "sara-two", reason: "changed" }],
    });
    expect(derive(stale).projectId).toBe("gala-two");
  });

  test("functions accept frozen drafts and never mutate existing state", () => {
    const original = chosen("Draft @Sara #Gala");
    for (const choice of Object.values(original.choices)) {
      choice.anchors.forEach(Object.freeze);
      Object.freeze(choice.anchors);
      Object.freeze(choice);
    }
    Object.freeze(original.choices);
    Object.freeze(original.literals);
    Object.freeze(original);
    const before = JSON.stringify(original);
    derive(original);
    editCaptureDraft(original, `😀 ${original.input}`);
    makeCaptureLiteral(original, "person", ctx);
    chooseCaptureReference(original, "project", "website", ctx);
    expect(JSON.stringify(original)).toBe(before);
  });
});

describe("project context fallback stays separate from source metadata", () => {
  test("prefills a valid ID without inventing a project token", () => {
    const draft = createCaptureDraft("Prepare agenda", {
      projectId: "website",
    });
    expect(derive(draft)).toMatchObject({
      title: "Prepare agenda",
      projectId: "website",
      tokens: [],
      needsResolution: false,
    });
    const literal = makeCaptureLiteral(draft, "project", ctx);
    expect(derive(literal).projectId).toBeUndefined();
    expect(literal.input).toBe(draft.input);
  });

  test("raw project ambiguity overrides the prefill until an ID is chosen", () => {
    const draft = createCaptureDraft("Prepare #Gala", { projectId: "website" });
    expect(derive(draft).needsResolution).toBe(true);
    expect(derive(draft).projectId).toBeUndefined();
    expect(
      derive(chooseCaptureReference(draft, "project", "gala-two", ctx)),
    ).toMatchObject({
      projectId: "gala-two",
      title: "Prepare",
      needsResolution: false,
    });
  });

  test("a unique typed project overrides the context fallback", () => {
    const draft = createCaptureDraft("Prepare #Website", {
      projectId: "gala-one",
    });
    expect(derive(draft)).toMatchObject({
      projectId: "website",
      title: "Prepare",
      needsResolution: false,
    });
  });

  test.each(["missing", "archived"])(
    "rejects unavailable context project %s",
    (projectId) => {
      expect(
        derive(createCaptureDraft("Prepare agenda", { projectId })),
      ).toMatchObject({
        needsResolution: true,
        selectionIssues: [
          { kind: "project", id: projectId, reason: "unavailable" },
        ],
      });
    },
  );

  test("a context project archived after capture opened is not silently retained", () => {
    const draft = createCaptureDraft("Prepare agenda", {
      projectId: "website",
    });
    const stale = context({
      projects: ctx.projects.map((project) =>
        project.id === "website"
          ? { ...project, status: "ARCHIVED" as const }
          : project,
      ),
    });
    expect(derive(draft, stale)).toMatchObject({
      needsResolution: true,
      selectionIssues: [
        { kind: "project", id: "website", reason: "unavailable" },
      ],
    });
    expect(derive(draft, stale).projectId).toBeUndefined();
  });
});
