import {
  addWorkingDays,
  calendarWeekday,
  deadlineInstant,
  endOfWorkWeek,
  isWorkingDay,
  todayInBusinessTz,
} from "../time";
import { findDates } from "./dates";
import { linkSpans, maskLinks, normalizeText, sourceSpan } from "./normalize";
import { findPriorities } from "./priorities";
import { findReferences } from "./references";
import { findTimes } from "./times";
import type {
  CaptureContext,
  CaptureExpression,
  CaptureSpan,
  CaptureToken,
  ParsedCapture,
} from "./types";

export type { CaptureContext, CaptureToken, ParsedCapture } from "./types";

function mask(
  text: string,
  spans: readonly CaptureSpan[],
  replacement = " ",
): string {
  const characters = text.split(""); // UTF-16 offsets, including surrogate pairs.
  for (const span of spans)
    for (let index = span.start; index < span.end; index++)
      characters[index] = replacement;
  return characters.join("");
}

function eligibleTime(
  text: string,
  time: CaptureExpression,
  date: CaptureExpression | undefined,
): boolean {
  const separator = /^[\s,;:()[\]{}–—-]*$/u;
  if (/^[\s\p{P}]*$/u.test(text.slice(time.end))) return true;
  if (!date) return false;
  if (time.end <= date.start)
    return separator.test(text.slice(time.end, date.start));
  return (
    time.start >= date.end && separator.test(text.slice(date.end, time.start))
  );
}

/** Pure, bilingual field inference. Saving/permissions belong to later services. */
export function parseCapture(
  input: string,
  ctx: CaptureContext,
): ParsedCapture {
  if (todayInBusinessTz(ctx.now) !== ctx.today)
    throw new RangeError(
      "Capture today must match its injected business instant.",
    );
  isWorkingDay(ctx.today, ctx.holidays); // Validate the explicit calendar context.
  const normalized = normalizeText(input);
  const matchingText = maskLinks(normalized.text);
  const references = findReferences(matchingText, ctx);
  const priorities = findPriorities(normalized.text);
  const metadata = [...references, ...priorities.tokens];
  const text = mask(matchingText, metadata, "\uFFFF");
  const proximityText = mask(matchingText, metadata);
  const dates = findDates(text, ctx.today);
  const date = dates.at(-1);
  const time = findTimes(mask(text, dates, "\uFFFF")).findLast((candidate) =>
    eligibleTime(proximityText, candidate, date),
  );
  const ownerId =
    references.find(
      (token) => token.kind === "person" && token.status === "resolved",
    )?.value ?? ctx.currentUserId;
  const projectId = references.find(
    (token) => token.kind === "project" && token.status === "resolved",
  )?.value;
  let dueDate = date?.value;
  if (!dueDate && time)
    dueDate =
      deadlineInstant(ctx.today, time.value).getTime() > ctx.now.getTime()
        ? ctx.today
        : addWorkingDays(ctx.today, 1, ctx.holidays);
  if (!dueDate && ownerId === ctx.currentUserId)
    dueDate = endOfWorkWeek(ctx.today);
  const expressions: CaptureToken[] = [];
  if (date)
    expressions.push({ ...date, kind: "date", text: "", removed: true });
  if (time)
    expressions.push({ ...time, kind: "time", text: "", removed: true });
  const tokens = [...metadata, ...expressions]
    .map((token) => {
      const span = sourceSpan(normalized, token);
      return { ...token, ...span, text: input.slice(span.start, span.end) };
    })
    .sort((a, b) => a.start - b.start);
  const remaining = mask(
    input,
    tokens.filter((token) => token.removed),
  )
    .replace(/\s+/gu, " ")
    .trim();
  // Clamp punctuation trimming so it cannot eat backward into a literal link.
  const trimmed = remaining.replace(/[\s\p{P}]+$/gu, "").trim();
  const literalEnd = linkSpans(remaining).at(-1)?.end ?? 0;
  const title =
    remaining.slice(0, Math.max(trimmed.length, literalEnd)).trim() || input;
  const warnings: ParsedCapture["warnings"] = [];
  if (dueDate) {
    if (calendarWeekday(dueDate) >= 5)
      warnings.push({ code: "weekend", date: dueDate });
    if (ctx.holidays.has(dueDate))
      warnings.push({ code: "holiday", date: dueDate });
  }
  return {
    title,
    ownerId,
    ...(projectId ? { projectId } : {}),
    ...(dueDate ? { dueDate } : {}),
    ...(time ? { dueTime: time.value } : {}),
    priority: priorities.priority,
    tokens,
    warnings,
    needsResolution: references.some((token) => token.status !== "resolved"),
  };
}
