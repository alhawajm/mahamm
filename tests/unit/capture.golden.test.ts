import { describe, expect, test } from "vitest";

import { parseCapture } from "../../src/lib/capture";
import type {
  CaptureContext,
  CapturePriority,
} from "../../src/lib/capture/types";

const context: CaptureContext = {
  today: "2026-10-28",
  now: new Date("2026-10-28T07:00:00Z"),
  currentUserId: "me",
  users: [
    { id: "sara", nameEn: "Sara Ahmed", nameAr: "سارة" },
    { id: "ali", nameEn: "Ali Hassan", nameAr: "علي" },
  ],
  projects: [{ id: "gala", name: "Gala 2026", status: "ACTIVE" }],
  holidays: new Set(),
  locale: "en",
};

// docs/05 §6.6: input/title strings are transcribed verbatim, in table order.
// PENDING is a later task-service concern, not a parser-side write or permission.
const golden: readonly [
  input: string,
  title: string,
  ownerId: string,
  projectId: string | undefined,
  dueDate: string,
  dueTime: string | undefined,
  priority: CapturePriority,
  weekend?: boolean,
][] = [
  [
    "Prepare Q1 report thursday",
    "Prepare Q1 report",
    "me",
    undefined,
    "2026-10-29",
    undefined,
    "NORMAL",
  ],
  [
    "Sponsor list @Sara #gala tomorrow !",
    "Sponsor list",
    "sara",
    "gala",
    "2026-10-29",
    undefined,
    "HIGH",
  ],
  [
    "Call venue 4pm",
    "Call venue",
    "me",
    undefined,
    "2026-10-28",
    "16:00",
    "NORMAL",
  ],
  [
    "Fix login bug !!",
    "Fix login bug",
    "me",
    undefined,
    "2026-10-29",
    undefined,
    "URGENT",
  ],
  [
    "Review Sunday plan next week",
    "Review Sunday plan",
    "me",
    undefined,
    "2026-11-01",
    undefined,
    "NORMAL",
  ],
  [
    "Book hall 15/12",
    "Book hall",
    "me",
    undefined,
    "2026-12-15",
    undefined,
    "NORMAL",
  ],
  [
    "Post on Instagram in 3 days",
    "Post on Instagram",
    "me",
    undefined,
    "2026-10-31",
    undefined,
    "NORMAL",
    true,
  ],
  [
    "تصميم الدعوة @سارة الخميس",
    "تصميم الدعوة",
    "sara",
    undefined,
    "2026-10-29",
    undefined,
    "NORMAL",
  ],
  [
    "مراجعة العقد بكرة الساعة 10",
    "مراجعة العقد",
    "me",
    undefined,
    "2026-10-29",
    "10:00",
    "NORMAL",
  ],
  [
    "اجتماع مع الرعاة الأسبوع الجاي !",
    "اجتماع مع الرعاة",
    "me",
    undefined,
    "2026-11-01",
    undefined,
    "HIGH",
  ],
  [
    "تقرير المبيعات بعد يومين #gala",
    "تقرير المبيعات",
    "me",
    "gala",
    "2026-10-30",
    undefined,
    "NORMAL",
    true,
  ],
  [
    "رفع التصاميم ٢٩/١٠",
    "رفع التصاميم",
    "me",
    undefined,
    "2026-10-29",
    undefined,
    "NORMAL",
  ],
  [
    "Thursday event planning tomorrow",
    "Thursday event planning",
    "me",
    undefined,
    "2026-10-29",
    undefined,
    "NORMAL",
  ],
  ["!", "!", "me", undefined, "2026-10-29", undefined, "NORMAL"],
  [
    "Email @Unknown about budget",
    "Email @Unknown about budget",
    "me",
    undefined,
    "2026-10-29",
    undefined,
    "NORMAL",
  ],
];

describe("capture parser · verbatim golden examples", () => {
  test.each(golden)(
    "%s",
    (input, title, ownerId, projectId, dueDate, dueTime, priority, weekend) => {
      const result = parseCapture(input, context);
      expect({
        title: result.title,
        ownerId: result.ownerId,
        projectId: result.projectId,
        dueDate: result.dueDate,
        dueTime: result.dueTime,
        priority: result.priority,
      }).toEqual({ title, ownerId, projectId, dueDate, dueTime, priority });
      expect(result.warnings).toEqual(
        weekend ? [{ code: "weekend", date: dueDate }] : [],
      );
      expect(result.needsResolution).toBe(input.includes("@Unknown"));
      for (const token of result.tokens)
        expect(input.slice(token.start, token.end)).toBe(token.text);
    },
  );
});
