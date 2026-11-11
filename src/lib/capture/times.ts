import type { CaptureExpression } from "./types";

/** Recognizable time syntax only; bare numbers are ordinary title text. */
export function findTimes(text: string): CaptureExpression[] {
  const result: CaptureExpression[] = [];
  const pattern =
    /(?<![\p{L}\p{M}\p{N}_:/])(?:(at|الساعه)\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|العصر|الصبح|الصباح|المساء)?(?![\p{L}\p{M}\p{N}_:])/gu;
  for (const match of text.matchAll(pattern)) {
    const [, introducer, hours, minutes, period] = match;
    if (!introducer && !minutes && !period) continue;
    let hour = Number(hours);
    const minute = Number(minutes ?? 0);
    if (minute > 59 || hour > 23 || (period && (hour < 1 || hour > 12)))
      continue;
    if (period) {
      const morning =
        period === "am" || period === "الصبح" || period === "الصباح";
      hour = (hour % 12) + (morning ? 0 : 12);
    } else if (hour >= 1 && hour <= 6) hour += 12;
    const end = match.index + match[0].trimEnd().length;
    result.push({
      start: match.index,
      end,
      value: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
    });
  }
  return result;
}
