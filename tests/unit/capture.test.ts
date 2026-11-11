import { describe, expect, test } from "vitest";

import { parseCapture } from "../../src/lib/capture";
import type { CaptureContext } from "../../src/lib/capture/types";

function context(patch: Partial<CaptureContext> = {}): CaptureContext {
  return {
    today: "2026-10-28",
    now: new Date("2026-10-28T07:00:00Z"),
    currentUserId: "me",
    users: [
      { id: "me", nameEn: "Mohamed Yusuf", nameAr: "محمد يوسف" },
      { id: "sara", nameEn: "Sara Ahmed", nameAr: "سارة" },
      { id: "ali", nameEn: "Ali Hassan", nameAr: "علي" },
    ],
    projects: [
      { id: "gala", name: "Gala 2026", status: "ACTIVE" },
      { id: "website", name: "Website Revamp", status: "ACTIVE" },
      { id: "arabic", name: "الحفل السنوي", status: "ACTIVE" },
      { id: "archived", name: "Old Campaign", status: "ARCHIVED" },
    ],
    holidays: new Set(),
    locale: "en",
    ...patch,
  };
}

describe("capture parser · date recognition through the public API", () => {
  test.each([
    ["today", "2026-10-28"],
    ["tod", "2026-10-28"],
    ["اليوم", "2026-10-28"],
    ["tomorrow", "2026-10-29"],
    ["tmrw", "2026-10-29"],
    ["tmr", "2026-10-29"],
    ["بكرة", "2026-10-29"],
    ["بكره", "2026-10-29"],
    ["غدا", "2026-10-29"],
    ["غداً", "2026-10-29"],
    ["باچر", "2026-10-29"],
    ["day after tomorrow", "2026-10-30"],
    ["بعد بكرة", "2026-10-30"],
    ["بعد غد", "2026-10-30"],
    ["eow", "2026-10-29"],
    ["end of week", "2026-10-29"],
    ["this week", "2026-10-29"],
    ["آخر الأسبوع", "2026-10-29"],
    ["نهاية الأسبوع", "2026-10-29"],
    ["هالأسبوع", "2026-10-29"],
    ["next week", "2026-11-01"],
    ["الأسبوع الجاي", "2026-11-01"],
    ["الأسبوع القادم", "2026-11-01"],
    ["in 2d", "2026-10-30"],
    ["بعد ٣ أيام", "2026-10-31"],
    ["in 2 weeks", "2026-11-11"],
    ["in 2w", "2026-11-11"],
    ["بعد أسبوعين", "2026-11-11"],
    ["بعد ۳ أسابيع", "2026-11-18"],
    ["29-10", "2026-10-29"],
    ["29/10/2026", "2026-10-29"],
    ["29 oct", "2026-10-29"],
    ["oct 29", "2026-10-29"],
    ["29 أكتوبر", "2026-10-29"],
    ["29 اكتوبر", "2026-10-29"],
    ["29 تشرين الأول", "2026-10-29"],
    ["۲۹/۱۰", "2026-10-29"],
  ])("removes %s and resolves %s", (expression, dueDate) => {
    const input = `Finish draft ${expression}`;
    const result = parseCapture(input, context());
    expect(result.title).toBe("Finish draft");
    expect(result.dueDate).toBe(dueDate);
    expect(result.tokens.filter((token) => token.kind === "date")).toEqual([
      expect.objectContaining({
        text: expression,
        value: dueDate,
        removed: true,
      }),
    ]);
  });

  test.each([
    ["sunday", "2026-11-01"],
    ["sun", "2026-11-01"],
    ["monday", "2026-11-02"],
    ["mon", "2026-11-02"],
    ["tuesday", "2026-11-03"],
    ["tue", "2026-11-03"],
    ["wednesday", "2026-10-28"],
    ["wed", "2026-10-28"],
    ["thursday", "2026-10-29"],
    ["thu", "2026-10-29"],
    ["friday", "2026-10-30"],
    ["fri", "2026-10-30"],
    ["saturday", "2026-10-31"],
    ["sat", "2026-10-31"],
    ["الأحد", "2026-11-01"],
    ["الاثنين", "2026-11-02"],
    ["الإثنين", "2026-11-02"],
    ["الثلاثاء", "2026-11-03"],
    ["الأربعاء", "2026-10-28"],
    ["الخميس", "2026-10-29"],
    ["الجمعة", "2026-10-30"],
    ["السبت", "2026-10-31"],
    ["يوم الخميس", "2026-10-29"],
    ["next thursday", "2026-11-05"],
    ["الخميس الجاي", "2026-11-05"],
    ["الخميس القادم", "2026-11-05"],
  ])(
    "recognizes weekday %s without removing other title text",
    (expression, dueDate) => {
      const result = parseCapture(`Review contract ${expression}`, context());
      expect(result.title).toBe("Review contract");
      expect(result.dueDate).toBe(dueDate);
    },
  );

  test.each([
    ["Draft tomorrow friday", "Draft tomorrow", "2026-10-30"],
    ["Draft friday today", "Draft friday", "2026-10-28"],
    ["Draft 29/10 next week", "Draft 29/10", "2026-11-01"],
    ["مسودة الخميس بعد بكرة", "مسودة الخميس", "2026-10-30"],
    ["Draft tomorrow in 2 weeks", "Draft tomorrow", "2026-11-11"],
  ])("only consumes the last complete date in %s", (input, title, dueDate) => {
    const result = parseCapture(input, context());
    expect(result.title).toBe(title);
    expect(result.dueDate).toBe(dueDate);
    expect(result.tokens.filter((token) => token.kind === "date")).toHaveLength(
      1,
    );
  });
});

describe("capture parser · time recognition and office-hour heuristics", () => {
  test.each([
    ["1pm", "13:00"],
    ["4pm", "16:00"],
    ["4:30pm", "16:30"],
    ["12pm", "12:00"],
    ["12am", "00:00"],
    ["9am", "09:00"],
    ["16:00", "16:00"],
    ["09:45", "09:45"],
    ["23:59", "23:59"],
    ["at 1", "13:00"],
    ["at 2", "14:00"],
    ["at 3", "15:00"],
    ["at 4", "16:00"],
    ["at 5", "17:00"],
    ["at 6", "18:00"],
    ["at 7", "07:00"],
    ["at 8", "08:00"],
    ["at 9", "09:00"],
    ["at 10", "10:00"],
    ["at 11", "11:00"],
    ["at 12", "12:00"],
    ["الساعة 4", "16:00"],
    ["الساعة 10", "10:00"],
    ["4 العصر", "16:00"],
    ["9 الصبح", "09:00"],
    ["٤ المساء", "16:00"],
    ["۴ المساء", "16:00"],
    ["٤:٣٠pm", "16:30"],
  ])("resolves %s beside an explicit date as %s", (expression, dueTime) => {
    const result = parseCapture(`Call tomorrow ${expression}`, context());
    expect(result.title).toBe("Call");
    expect(result.dueDate).toBe("2026-10-29");
    expect(result.dueTime).toBe(dueTime);
  });

  test.each([
    ["Call 11am", "2026-10-28", "11:00"],
    ["Call 9am", "2026-10-29", "09:00"],
    ["Call 10am", "2026-10-29", "10:00"],
    ["Call 00:00", "2026-10-29", "00:00"],
    ["Call at 6", "2026-10-28", "18:00"],
    ["Call at 7", "2026-10-29", "07:00"],
  ])(
    "uses the injected instant for a date-free time: %s",
    (input, dueDate, dueTime) => {
      const result = parseCapture(input, context());
      expect(result.title).toBe("Call");
      expect(result.dueDate).toBe(dueDate);
      expect(result.dueTime).toBe(dueTime);
    },
  );

  test.each(["24:00", "16:60", "13pm", "0pm", "99:99", "at 99"])(
    "leaves invalid time %s in the title",
    (expression) => {
      const result = parseCapture(`Call ${expression}`, context());
      expect(result.title).toBe(`Call ${expression}`);
      expect(result.dueTime).toBeUndefined();
    },
  );

  test("past time skips the Friday/Saturday weekend", () => {
    const result = parseCapture(
      "Call 9am",
      context({ today: "2026-10-29", now: new Date("2026-10-29T07:00:00Z") }),
    );
    expect(result.dueDate).toBe("2026-11-01");
    expect(result.warnings).toEqual([]);
  });

  test("past time skips holidays after the weekend", () => {
    const result = parseCapture(
      "Call 9am",
      context({
        today: "2026-10-29",
        now: new Date("2026-10-29T07:00:00Z"),
        holidays: new Set(["2026-11-01", "2026-11-02"]),
      }),
    );
    expect(result.dueDate).toBe("2026-11-03");
  });
});

describe("capture parser · people and projects", () => {
  test.each([
    ["@Sara", "sara"],
    ["@sArA", "sara"],
    ["@Sar", "sara"],
    ["@Sara_Ahmed", "sara"],
    ["@سارة", "sara"],
    ["@ساره", "sara"],
    ["@ســارة", "sara"],
    ["@سَارَة", "sara"],
    ["@Ali", "ali"],
    ["@علـي", "ali"],
    ["@على", "ali"],
  ])(
    "resolves %s while preserving unparsed title spelling",
    (reference, ownerId) => {
      const input = `إرسال DRAFT ${reference}`;
      const result = parseCapture(input, context());
      expect(result.title).toBe("إرسال DRAFT");
      expect(result.ownerId).toBe(ownerId);
      expect(result.dueDate).toBeUndefined();
      expect(result.needsResolution).toBe(false);
      expect(result.tokens).toContainEqual(
        expect.objectContaining({
          kind: "person",
          text: reference,
          value: ownerId,
          status: "resolved",
          removed: true,
        }),
      );
    },
  );

  test.each([
    ["#GALA", "gala"],
    ["#gal", "gala"],
    ["#Gala_2026", "gala"],
    ["#Website", "website"],
    ["#Website_Revamp", "website"],
    ["#الحفل", "arabic"],
    ["#الحفل_السنوي", "arabic"],
  ])("resolves active project %s", (reference, projectId) => {
    const result = parseCapture(`Send draft ${reference}`, context());
    expect(result.title).toBe("Send draft");
    expect(result.projectId).toBe(projectId);
    expect(result.ownerId).toBe("me");
    expect(result.dueDate).toBe("2026-10-29");
  });

  test.each(["@Nobody", "@Sara_Unknown", "@Hassan"])(
    "preserves unknown person %s for resolution",
    (reference) => {
      const input = `Email ${reference} about budget`;
      const result = parseCapture(input, context());
      expect(result.title).toBe(input);
      expect(result.ownerId).toBe("me");
      expect(result.needsResolution).toBe(true);
      expect(result.tokens).toContainEqual(
        expect.objectContaining({
          kind: "person",
          text: reference,
          status: "unknown",
          candidateIds: [],
          removed: false,
        }),
      );
    },
  );

  test.each(["#Missing", "#Old_Campaign"])(
    "preserves unavailable project %s",
    (reference) => {
      const input = `File report ${reference}`;
      const result = parseCapture(input, context());
      expect(result.title).toBe(input);
      expect(result.projectId).toBeUndefined();
      expect(result.needsResolution).toBe(true);
    },
  );

  test("ambiguous person prefix returns candidates without assigning either", () => {
    const ctx = context();
    ctx.users = [
      ...ctx.users,
      { id: "sarah", nameEn: "Sarah Khalid", nameAr: "سارا" },
    ];
    const result = parseCapture("Draft @Sa", ctx);
    expect(result.title).toBe("Draft @Sa");
    expect(result.ownerId).toBe("me");
    expect(result.needsResolution).toBe(true);
    expect(result.tokens).toContainEqual(
      expect.objectContaining({
        kind: "person",
        status: "ambiguous",
        candidateIds: ["sara", "sarah"],
        removed: false,
      }),
    );
  });

  test("ambiguous project prefix returns candidates without selecting either", () => {
    const ctx = context();
    ctx.projects = [
      ...ctx.projects,
      { id: "gala-next", name: "Gala 2027", status: "ACTIVE" },
    ];
    const result = parseCapture("Draft #Gala", ctx);
    expect(result.title).toBe("Draft #Gala");
    expect(result.projectId).toBeUndefined();
    expect(result.needsResolution).toBe(true);
    expect(result.tokens).toContainEqual(
      expect.objectContaining({
        kind: "project",
        status: "ambiguous",
        candidateIds: ["gala", "gala-next"],
        removed: false,
      }),
    );
  });

  test("inactive users are not valid assignees", () => {
    const result = parseCapture(
      "Draft @Ali",
      context({ users: [{ id: "ali", nameEn: "Ali Hassan", active: false }] }),
    );
    expect(result.title).toBe("Draft @Ali");
    expect(result.ownerId).toBe("me");
    expect(result.needsResolution).toBe(true);
  });

  test("two named people remain unresolved as chosen by the user", () => {
    const result = parseCapture("Draft @Sara @Ali", context());
    expect(result.title).toBe("Draft @Sara @Ali");
    expect(result.ownerId).toBe("me");
    expect(result.needsResolution).toBe(true);
    expect(
      result.tokens
        .filter((token) => token.kind === "person")
        .every(
          (token) =>
            token.kind === "person" &&
            !token.removed &&
            token.status === "ambiguous",
        ),
    ).toBe(true);
  });

  test("two named projects remain unresolved as chosen by the user", () => {
    const result = parseCapture("Draft #Gala #Website", context());
    expect(result.title).toBe("Draft #Gala #Website");
    expect(result.projectId).toBeUndefined();
    expect(result.needsResolution).toBe(true);
  });

  test("explicit self-assignment keeps the end-of-week default", () => {
    const result = parseCapture("Draft @Mohamed", context());
    expect(result.title).toBe("Draft");
    expect(result.ownerId).toBe("me");
    expect(result.dueDate).toBe("2026-10-29");
  });
});

describe("capture parser · source preservation and priorities", () => {
  test.each([
    ["Write report !", "Write report", "HIGH"],
    ["!! Write report", "Write report", "URGENT"],
    ["Write ! report", "Write report", "HIGH"],
    ["Write\n!!\nreport", "Write report", "URGENT"],
    ["Write report!", "Write report", "NORMAL"],
    ["Write wow! report", "Write wow! report", "NORMAL"],
    ["Write !!! report", "Write !!! report", "NORMAL"],
    ["Write !urgent report", "Write !urgent report", "NORMAL"],
    ["Write！ report", "Write！ report", "NORMAL"],
  ])("only standalone priority markers count: %s", (input, title, priority) => {
    const result = parseCapture(input, context());
    expect(result.title).toBe(title);
    expect(result.priority).toBe(priority);
  });

  test.each([
    "🚀 Prepare @سَارَة ٢٩/١٠ !",
    "👩‍💻 Review @Ali #Gala_2026 tomorrow 4pm !!",
    "إعداد التَّقرير @ســارة غداً",
    "Save 🗓️ report ۲۹/۱۰",
    "مراجعة Draft #الحفل_السنوي الخميس الساعة ٤",
  ])("returns nonoverlapping original UTF-16 spans for %s", (input) => {
    const result = parseCapture(input, context());
    expect(result.tokens.length).toBeGreaterThan(0);
    let end = 0;
    for (const token of result.tokens) {
      expect(token.start).toBeGreaterThanOrEqual(end);
      expect(token.end).toBeGreaterThan(token.start);
      expect(input.slice(token.start, token.end)).toBe(token.text);
      end = token.end;
    }
  });

  test("keeps original Arabic/Latin title content rather than normalized matching text", () => {
    const result = parseCapture("إعداد الـدَعوة Q۳ @ساره بكرة", context());
    expect(result.title).toBe("إعداد الـدَعوة Q۳");
  });

  test("collapses whitespace and trims trailing punctuation after token removal", () => {
    const result = parseCapture("  Draft\t  report...  tomorrow  ", context());
    expect(result.title).toBe("Draft report");
  });

  test.each(["tomorrow", "@Sara", "#Gala", "!!"])(
    "never discards a token-only title: %s",
    (input) => {
      expect(parseCapture(input, context()).title).toBe(input);
    },
  );

  test("English and Arabic locales recognize both scripts identically", () => {
    const input = "إعداد Report @Sara #gala بكرة 4pm !";
    expect(parseCapture(input, context({ locale: "ar" }))).toEqual(
      parseCapture(input, context({ locale: "en" })),
    );
  });

  test("reports weekend and holiday warnings without silently moving an explicit date", () => {
    const result = parseCapture(
      "Draft friday",
      context({ holidays: new Set(["2026-10-30"]) }),
    );
    expect(result.dueDate).toBe("2026-10-30");
    expect(result.warnings).toEqual([
      { code: "weekend", date: "2026-10-30" },
      { code: "holiday", date: "2026-10-30" },
    ]);
  });

  test("holiday warning applies to a weekday date", () => {
    const result = parseCapture(
      "Draft tomorrow",
      context({ holidays: new Set(["2026-10-29"]) }),
    );
    expect(result.dueDate).toBe("2026-10-29");
    expect(result.warnings).toEqual([{ code: "holiday", date: "2026-10-29" }]);
  });

  test("a date-like project name is a project rather than a second date", () => {
    const result = parseCapture(
      "Draft #Tomorrow",
      context({
        projects: [
          { id: "tomorrow-project", name: "Tomorrow", status: "ACTIVE" },
        ],
      }),
    );
    expect(result.title).toBe("Draft");
    expect(result.projectId).toBe("tomorrow-project");
    expect(result.dueDate).toBe("2026-10-29");
    expect(result.tokens.some((token) => token.kind === "date")).toBe(false);
  });

  test("date-like unknown reference content is preserved and not partially parsed", () => {
    const result = parseCapture("Draft @Tomorrow", context());
    expect(result.title).toBe("Draft @Tomorrow");
    expect(result.needsResolution).toBe(true);
    expect(result.tokens.some((token) => token.kind === "date")).toBe(false);
  });

  test("does not mutate the injected context or its collections", () => {
    const ctx = context({ holidays: new Set(["2026-10-29"]) });
    const before = JSON.stringify({ ...ctx, holidays: [...ctx.holidays] });
    const first = parseCapture("Draft @Sara tomorrow", ctx);
    const second = parseCapture("Draft @Sara tomorrow", ctx);
    expect(second).toEqual(first);
    expect(JSON.stringify({ ...ctx, holidays: [...ctx.holidays] })).toBe(
      before,
    );
  });
});

describe("capture parser · resolved conflict rules and complete references", () => {
  test.each([
    ["Draft ! !!", "URGENT"],
    ["Draft !! !", "URGENT"],
    ["Draft ! !", "HIGH"],
    ["Draft !! !!", "URGENT"],
    ["! Draft !! !", "URGENT"],
  ])("uses the highest standalone priority in %s", (input, priority) => {
    const result = parseCapture(input, context());
    expect(result.title).toBe("Draft");
    expect(result.priority).toBe(priority);
    expect(
      result.tokens.filter((token) => token.kind === "priority"),
    ).toHaveLength(
      input.split(" ").filter((word) => word === "!" || word === "!!").length,
    );
  });

  test.each([
    ["Draft @Sara Ahmed tomorrow", "sara"],
    ["Draft @Ali Hassan tomorrow", "ali"],
    ["Draft @محمد يوسف tomorrow", "me"],
  ])("matches the entire known spaced person name in %s", (input, ownerId) => {
    const result = parseCapture(input, context());
    expect(result.title).toBe("Draft");
    expect(result.ownerId).toBe(ownerId);
    expect(result.needsResolution).toBe(false);
    expect(result.tokens.find((token) => token.kind === "person")?.text).toBe(
      input.slice(input.indexOf("@"), input.indexOf(" tomorrow")),
    );
  });

  test.each([
    ["Draft #Website Revamp tomorrow", "website"],
    ["Draft #Gala 2026 tomorrow", "gala"],
    ["Draft #الحفل السنوي tomorrow", "arabic"],
  ])(
    "matches the entire known spaced project name in %s",
    (input, projectId) => {
      const result = parseCapture(input, context());
      expect(result.title).toBe("Draft");
      expect(result.projectId).toBe(projectId);
      expect(result.dueDate).toBe("2026-10-29");
      expect(result.needsResolution).toBe(false);
      expect(
        result.tokens.find((token) => token.kind === "project")?.text,
      ).toBe(input.slice(input.indexOf("#"), input.indexOf(" tomorrow")));
    },
  );

  test("repeated aliases for the same person do not create a false conflict", () => {
    const result = parseCapture("Draft @Sara @سارة", context());
    expect(result.title).toBe("Draft");
    expect(result.ownerId).toBe("sara");
    expect(result.needsResolution).toBe(false);
    expect(
      result.tokens.filter((token) => token.kind === "person"),
    ).toHaveLength(2);
  });

  test("repeated aliases for the same project do not create a false conflict", () => {
    const result = parseCapture("Draft #Gala #Gala_2026", context());
    expect(result.title).toBe("Draft");
    expect(result.projectId).toBe("gala");
    expect(result.needsResolution).toBe(false);
  });

  test.each(["Draft @Sara @Nobody", "Draft @Nobody @Sara"])(
    "a known person plus an unknown person remains unresolved: %s",
    (input) => {
      const result = parseCapture(input, context());
      expect(result.title).toBe(input);
      expect(result.ownerId).toBe("me");
      expect(result.needsResolution).toBe(true);
      expect(result.tokens.every((token) => !token.removed)).toBe(true);
    },
  );

  test.each(["Draft #Gala #Missing", "Draft #Missing #Gala"])(
    "a known project plus an unknown project remains unresolved: %s",
    (input) => {
      const result = parseCapture(input, context());
      expect(result.title).toBe(input);
      expect(result.projectId).toBeUndefined();
      expect(result.needsResolution).toBe(true);
      expect(result.tokens.every((token) => !token.removed)).toBe(true);
    },
  );

  test("an English-only active person can be resolved without an Arabic alias", () => {
    const result = parseCapture(
      "Draft @Noor",
      context({ users: [{ id: "noor", nameEn: "Noor Ali", nameAr: null }] }),
    );
    expect(result.title).toBe("Draft");
    expect(result.ownerId).toBe("noor");
    expect(result.needsResolution).toBe(false);
  });

  test("a project without an explicit status is part of the supplied active directory", () => {
    const result = parseCapture(
      "Draft #Release",
      context({ projects: [{ id: "release", name: "Release" }] }),
    );
    expect(result.title).toBe("Draft");
    expect(result.projectId).toBe("release");
  });
});

describe("capture parser · literal URLs", () => {
  test.each([
    "Review https://example.com/#Gala",
    "Review https://example.com/29/10",
    "Review https://example.com/?at=4pm",
    "Review https://example.com/?due=tomorrow",
    "Review www.example.com/?date=29/10#Sara",
    "Review https://example.com/@Sara/",
    "Review https://example.com/",
    "Review https://example.com/#",
    "Review https://example.com/?",
    "Review HTTPS://EXAMPLE.COM/#Gala",
    "https://example.com/#Gala",
  ])("preserves %s without interpreting URL contents", (input) => {
    const result = parseCapture(input, context());
    expect(result.title).toBe(input);
    expect(result.tokens).toEqual([]);
    expect(result.dueDate).toBe("2026-10-29");
    expect(result.dueTime).toBeUndefined();
    expect(result.projectId).toBeUndefined();
    expect(result.needsResolution).toBe(false);
  });

  test("preserves a URL's trailing slash after consuming following metadata", () => {
    const result = parseCapture(
      "Review https://example.com/ tomorrow !",
      context(),
    );
    expect(result.title).toBe("Review https://example.com/");
    expect(result.dueDate).toBe("2026-10-29");
    expect(result.priority).toBe("HIGH");
  });

  test("real metadata after a URL is still parsed", () => {
    const result = parseCapture(
      "Review https://example.com/#Gala @Ali tomorrow 4pm",
      context(),
    );
    expect(result.title).toBe("Review https://example.com/#Gala");
    expect(result.ownerId).toBe("ali");
    expect(result.projectId).toBeUndefined();
    expect(result.dueDate).toBe("2026-10-29");
    expect(result.dueTime).toBe("16:00");
  });
});

describe("capture parser · time eligibility and explicit context", () => {
  test.each([
    ["Call 4pm tomorrow about budget", "Call about budget"],
    ["Call tomorrow 4pm about budget", "Call about budget"],
    ["Call tomorrow @Sara 4pm about budget", "Call about budget"],
  ])("accepts a time adjacent to the selected date: %s", (input, title) => {
    const result = parseCapture(input, context());
    expect(result.title).toBe(title);
    expect(result.dueDate).toBe("2026-10-29");
    expect(result.dueTime).toBe("16:00");
  });

  test.each([
    ["Call 4pm about budget tomorrow", "Call 4pm about budget"],
    ["Call 4pm about budget", "Call 4pm about budget"],
  ])(
    "leaves a nonadjacent, nonfinal time as ordinary title content: %s",
    (input, title) => {
      const result = parseCapture(input, context());
      expect(result.title).toBe(title);
      expect(result.dueTime).toBeUndefined();
      expect(result.tokens.some((token) => token.kind === "time")).toBe(false);
    },
  );

  test("time at the meaningful end is eligible even with following reference/priority metadata", () => {
    const result = parseCapture("Call 4pm @Sara #Gala !", context());
    expect(result.title).toBe("Call");
    expect(result.ownerId).toBe("sara");
    expect(result.projectId).toBe("gala");
    expect(result.dueDate).toBe("2026-10-28");
    expect(result.dueTime).toBe("16:00");
    expect(result.priority).toBe("HIGH");
  });

  test("only consumes the last eligible time while preserving earlier time words", () => {
    const result = parseCapture("Call tomorrow 9am and 4pm", context());
    expect(result.title).toBe("Call 9am and");
    expect(result.dueDate).toBe("2026-10-29");
    expect(result.dueTime).toBe("16:00");
    expect(result.tokens.filter((token) => token.kind === "time")).toHaveLength(
      1,
    );
  });

  test("a later ineligible time does not displace an earlier eligible one", () => {
    const result = parseCapture("Call tomorrow 4pm 5pm details", context());
    expect(result.title).toBe("Call 5pm details");
    expect(result.dueDate).toBe("2026-10-29");
    expect(result.dueTime).toBe("16:00");
  });

  test.each([
    { now: new Date(Number.NaN) },
    { today: "2026-10-29" },
    { today: "2026-02-30" },
    { holidays: new Set(["2026-02-30"]) },
    { holidays: new Set(["not-a-date"]) },
  ])(
    "rejects an invalid or inconsistent explicit calendar context: %o",
    (patch) => {
      expect(() => parseCapture("Draft tomorrow", context(patch))).toThrow(
        RangeError,
      );
    },
  );
});
