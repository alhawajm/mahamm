import { describe, expect, test } from "vitest";

import { parseCapture } from "../../src/lib/capture";
import {
  maskLinks,
  normalizeForMatch,
  normalizeText,
  sourceSpan,
} from "../../src/lib/capture/normalize";
import { findReferences } from "../../src/lib/capture/references";
import { findTimes } from "../../src/lib/capture/times";
import type { CaptureContext } from "../../src/lib/capture/types";

const context: CaptureContext = {
  today: "2026-10-28",
  now: new Date("2026-10-28T07:00:00Z"),
  currentUserId: "me",
  locale: "en",
  holidays: new Set(),
  users: [
    { id: "me", nameEn: "Mohamed Yusuf", nameAr: "محمد يوسف" },
    { id: "sara", nameEn: "Sara Ahmed", nameAr: "سارة أحمد" },
    { id: "ali", nameEn: "Ali Hassan", nameAr: "علي حسن" },
    { id: "inactive", nameEn: "Old User", active: false },
  ],
  projects: [
    { id: "gala", name: "Gala 2026", status: "ACTIVE" },
    { id: "website", name: "Website Revamp" },
    { id: "archive", name: "Old Project", status: "ARCHIVED" },
  ],
};

function references(input: string, ctx = context) {
  return findReferences(normalizeForMatch(input), ctx);
}

function times(input: string) {
  return findTimes(normalizeForMatch(input));
}

describe("capture matching normalization and source spans", () => {
  test.each([
    ["٠١٢٣٤٥٦٧٨٩", "0123456789"],
    ["۰۱۲۳۴۵۶۷۸۹", "0123456789"],
    ["أ إ آ ا ى ة", "ا ا ا ا ي ه"],
    ["سَـارَة غداً", "ساره غدا"],
    ["Prepare Q1 REPORT", "prepare q1 report"],
    ["😀 مرحباً Q٤", "😀 مرحبا q4"],
  ])("normalizes %s for matching only", (input, expected) => {
    expect(normalizeForMatch(input)).toBe(expected);
  });

  test("empty input has no source positions", () => {
    expect(normalizeText("")).toEqual({ text: "", starts: [], ends: [] });
  });

  test("a surrogate pair and lowercase expansion retain original offsets", () => {
    const normalized = normalizeText("İ😀أَ");
    expect(normalized.text).toBe("i\u0307😀ا");
    expect(normalized.starts).toEqual([0, 0, 1, 1, 3]);
    expect(normalized.ends).toEqual([1, 1, 3, 3, 5]);
    expect(sourceSpan(normalized, { start: 0, end: 2 })).toEqual({
      start: 0,
      end: 1,
    });
    expect(sourceSpan(normalized, { start: 2, end: 4 })).toEqual({
      start: 1,
      end: 3,
    });
  });

  test.each(["@سَـارة", "غداً", "٢٩/١٠", "۴:۳۰pm"])(
    "maps normalized %s to its complete original spelling",
    (token) => {
      const input = `😀 اكتب ${token} الآن`;
      const normalized = normalizeText(input);
      const query = normalizeForMatch(token);
      const start = normalized.text.indexOf(query);
      const span = sourceSpan(normalized, { start, end: start + query.length });
      expect(input.slice(span.start, span.end)).toBe(token);
      expect(span.start).toBe(input.indexOf(token));
      expect(span.end).toBe(input.indexOf(token) + token.length);
    },
  );

  test("a removed leading mark does not shift later token offsets", () => {
    const input = "ـ😀 @Sara";
    const normalized = normalizeText(input);
    const token = findReferences(normalized.text, context)[0];
    const span = sourceSpan(normalized, token);
    expect(input.slice(span.start, span.end)).toBe("@Sara");
  });

  test("URL masking preserves UTF-16 positions and surrounding task text", () => {
    const input =
      "😀 see https://example.com/#Gala?due=tomorrow and www.example.com/4pm";
    const masked = maskLinks(input);
    expect(masked.length).toBe(input.length);
    expect(masked.slice(0, input.indexOf("https:"))).toBe("😀 see ");
    expect(masked.includes(" and ")).toBe(true);
    expect(masked).not.toMatch(/Gala|tomorrow|4pm/);
    expect(maskLinks("No URL here")).toBe("No URL here");
  });
});

describe("capture people and projects", () => {
  test.each([
    ["Send @Sara tomorrow", "person", "sara", "@sara"],
    ["Send @sArA_AhMeD tomorrow", "person", "sara", "@sara_ahmed"],
    ["Send @Sara Ahmed tomorrow", "person", "sara", "@sara ahmed"],
    ["تصميم @ساره", "person", "sara", "@ساره"],
    ["تصميم @سَـارة أَحمد الخميس", "person", "sara", "@ساره احمد"],
    ["Send @Al tomorrow", "person", "ali", "@al"],
    ["Prepare #Gala tomorrow", "project", "gala", "#gala"],
    ["Prepare #Gala_2026 tomorrow", "project", "gala", "#gala_2026"],
    ["Prepare #Gala 2026 tomorrow", "project", "gala", "#gala 2026"],
    [
      "Prepare #Website Revamp tomorrow",
      "project",
      "website",
      "#website revamp",
    ],
  ])(
    "recognizes %s without absorbing following title words",
    (input, kind, id, text) => {
      const [token] = references(input);
      expect(token).toMatchObject({
        kind,
        value: id,
        candidateIds: [id],
        status: "resolved",
        removed: true,
        text,
      });
      expect(normalizeForMatch(input).slice(token.start, token.end)).toBe(text);
    },
  );

  test("the same user matched through both names is one candidate", () => {
    const ctx = {
      ...context,
      users: [{ id: "one", nameEn: "Ali", nameAr: "Ali" }],
    };
    expect(references("For @Ali", ctx)[0].candidateIds).toEqual(["one"]);
  });

  test("inactive people and archived projects are not resolved", () => {
    expect(references("Email @Old about #Old")).toEqual([
      expect.objectContaining({
        kind: "person",
        status: "unknown",
        candidateIds: [],
        removed: false,
      }),
      expect.objectContaining({
        kind: "project",
        status: "unknown",
        candidateIds: [],
        removed: false,
      }),
    ]);
  });

  test.each(["@Unknown", "#Unknown", "@Ahmed"])(
    "%s remains unresolved without consuming following words",
    (marker) => {
      const [token] = references(`Email ${marker} about budget`);
      expect(token).toMatchObject({
        status: "unknown",
        text: marker.toLowerCase(),
        candidateIds: [],
        removed: false,
      });
      expect(token.value).toBeUndefined();
    },
  );

  test("ambiguous first names return candidates without selecting one", () => {
    const ctx = {
      ...context,
      users: [
        ...context.users,
        { id: "sarah", nameEn: "Sarah Adel", nameAr: "سارة عادل" },
      ],
    };
    expect(references("For @Sara tomorrow", ctx)[0]).toMatchObject({
      status: "ambiguous",
      candidateIds: ["sara", "sarah"],
      removed: false,
    });
    expect(references("For @Sara Ahmed tomorrow", ctx)[0]).toMatchObject({
      status: "resolved",
      candidateIds: ["sara"],
      value: "sara",
      text: "@sara ahmed",
    });
  });

  test("ambiguous projects return choices", () => {
    const ctx = {
      ...context,
      projects: [...context.projects, { id: "gala-next", name: "Gala 2027" }],
    };
    expect(references("Prepare #Gala", ctx)[0]).toMatchObject({
      status: "ambiguous",
      candidateIds: ["gala", "gala-next"],
      removed: false,
    });
  });

  test("different people and projects remain unresolved in the original line", () => {
    const tokens = references("Ask @Ali @Sara about #Gala #Website");
    expect(tokens).toHaveLength(4);
    for (const token of tokens) {
      expect(token.status).toBe("ambiguous");
      expect(token.removed).toBe(false);
      expect(token.value).toBeUndefined();
    }
  });

  test("repeating the same person and project does not create a conflict", () => {
    const tokens = references("Ask @Ali @Ali about #Gala #Gala");
    expect(tokens).toHaveLength(4);
    for (const token of tokens) {
      expect(token.status).toBe("resolved");
      expect(token.removed).toBe(true);
    }
  });

  test("known and unknown references do not silently choose an owner", () => {
    const [known, unknown] = references("Ask @Ali @Unknown");
    expect(known).toMatchObject({ status: "ambiguous", removed: false });
    expect(known.value).toBeUndefined();
    expect(unknown).toMatchObject({ status: "unknown", removed: false });
  });

  test.each([
    "alice@example.com",
    "https://example.com/#Gala",
    "budget#Gala",
    "word_@Ali",
    "@@Ali",
    "##Gala",
    "@",
    "#",
  ])("does not parse reference markers embedded in %s", (input) => {
    expect(references(input)).toEqual([]);
  });

  test("parentheses and punctuation can delimit real references", () => {
    expect(
      references("Ask (@Ali), #Gala.").map((token) => token.value),
    ).toEqual(["ali", "gala"]);
  });

  test("missing Arabic names and whitespace aliases do not become matches", () => {
    const ctx = {
      ...context,
      users: [{ id: "one", nameEn: "Ali", nameAr: null }],
      projects: [{ id: "one", name: " Website   Revamp " }],
    };
    expect(
      references("Ask @Ali about #Website\tRevamp", ctx).map(
        (token) => token.value,
      ),
    ).toEqual(["one", "one"]);
  });
});

describe("capture lexical composition", () => {
  test.each([
    "29 oct 20266",
    "29 oct 26",
    "oct 29 26",
    "29 oct 2026-10-29",
    "2026-10-29",
  ])("does not consume a valid prefix of malformed date %s", (input) => {
    const result = parseCapture(input, context);
    expect(result.title).toBe(input);
    expect(result.tokens.filter((token) => token.kind === "date")).toEqual([]);
  });

  test.each(["Email tomorrow@example.com", "Email sunday@example.com"])(
    "preserves date words inside an email address: %s",
    (input) => {
      const result = parseCapture(input, context);
      expect(result.title).toBe(input);
      expect(result.tokens).toEqual([]);
    },
  );

  test("does not attach an email local-part as a time beside a date", () => {
    const result = parseCapture("Call tomorrow at 4pm@example.com", context);
    expect(result.title).toBe("Call at 4pm@example.com");
    expect(result.dueTime).toBeUndefined();
    expect(result.tokens.map((token) => token.kind)).toEqual(["date"]);
  });

  test("a URL supplies a real title beside a standalone high-priority marker", () => {
    const result = parseCapture("https://example.com !", context);
    expect(result.title).toBe("https://example.com");
    expect(result.priority).toBe("HIGH");
    expect(result.tokens).toEqual([
      expect.objectContaining({ kind: "priority", text: "!", value: "HIGH" }),
    ]);
  });

  test.each([
    "Read (https://example.com/)",
    'Read "https://example.com/"',
    "Read (https://example.com/#)",
  ])(
    "preserves URL punctuation inside surrounding punctuation: %s",
    (input) => {
      const result = parseCapture(input, context);
      expect(result.title).toBe(input);
      expect(result.tokens).toEqual([]);
    },
  );

  test.each(["Call 4pm https://example.com", "Call 4pm tomorrow@example.com"])(
    "literal content after a time is meaningful trailing text: %s",
    (input) => {
      const result = parseCapture(input, context);
      expect(result.title).toBe(input);
      expect(result.dueTime).toBeUndefined();
      expect(result.tokens).toEqual([]);
    },
  );

  test.each([
    ["Read https://example.com/ .", "Read https://example.com/"],
    ["Read https://example.com/ ?", "Read https://example.com/"],
    ["Read (HTTPS://EXAMPLE.COM/)", "Read (HTTPS://EXAMPLE.COM/)"],
  ])(
    "trims outside literal links without damaging them: %s",
    (input, title) => {
      const result = parseCapture(input, context);
      expect(result.title).toBe(title);
      expect(result.tokens).toEqual([]);
    },
  );

  test.each([
    "Call at tomorrow 4pm",
    "Call at @Sara 4pm tomorrow",
    "next @Sara week",
    "day @Sara after tomorrow",
  ])("does not bridge other metadata into overlapping spans: %s", (input) => {
    const result = parseCapture(input, context);
    for (let index = 1; index < result.tokens.length; index++)
      expect(result.tokens[index].start).toBeGreaterThanOrEqual(
        result.tokens[index - 1].end,
      );
    for (const token of result.tokens)
      expect(input.slice(token.start, token.end)).toBe(token.text);
  });

  test("metadata cannot join separate words into an invented next-week phrase", () => {
    const result = parseCapture("next @Sara week", context);
    expect(result.dueDate).toBeUndefined();
    expect(result.title).toBe("next week");
    expect(result.tokens.map((token) => token.kind)).toEqual(["person"]);
  });
});

describe("capture time syntax", () => {
  test.each([
    ["4pm", "16:00"],
    ["4:30pm", "16:30"],
    ["4:30 pm", "16:30"],
    ["16:00", "16:00"],
    ["at 4", "16:00"],
    ["at 6", "18:00"],
    ["at 7", "07:00"],
    ["at 11", "11:00"],
    ["at 12", "12:00"],
    ["at 13", "13:00"],
    ["12am", "00:00"],
    ["12pm", "12:00"],
    ["1am", "01:00"],
    ["الساعة 4", "16:00"],
    ["4 العصر", "16:00"],
    ["9 الصبح", "09:00"],
    ["9 الصباح", "09:00"],
    ["٤ المساء", "16:00"],
    ["۴:۳۰PM", "16:30"],
    ["00:30", "00:30"],
    ["23:59", "23:59"],
  ])("reads %s as %s", (input, value) => {
    const normalized = normalizeForMatch(input);
    expect(times(input)).toEqual([{ start: 0, end: normalized.length, value }]);
  });

  test.each([
    "4",
    "Q4",
    "version16:00",
    "24:00",
    "16:60",
    "16:00:30",
    "0pm",
    "13am",
    "4pmish",
    "29/10",
    "4/10",
    "_4pm",
  ])("leaves non-time or malformed syntax %s alone", (input) => {
    expect(times(input)).toEqual([]);
  });

  test("records exact time spans without absorbing surrounding spaces", () => {
    const input = "Call at 4 tomorrow or 10am  ";
    expect(times(input)).toEqual([
      { start: 5, end: 9, value: "16:00" },
      { start: 22, end: 26, value: "10:00" },
    ]);
  });

  test("maps a normalized Arabic time back to the original characters", () => {
    const input = "😀 اتصل السَّاعة ٤:٣٠ المساء";
    const normalized = normalizeText(input);
    const [time] = findTimes(normalized.text);
    const span = sourceSpan(normalized, time);
    expect(input.slice(span.start, span.end)).toBe("السَّاعة ٤:٣٠ المساء");
    expect(time.value).toBe("16:30");
  });
});
