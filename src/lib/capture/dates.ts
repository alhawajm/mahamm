import {
  addCalendarDays,
  calendarDateFromParts,
  calendarWeekday,
  endOfWorkWeek,
} from "../time";
import {
  monthWords,
  relativeDateWords,
  weekdayWords,
  wordAlternatives,
} from "./lexicon";
import { normalizeForMatch } from "./normalize";
import type { CaptureExpression } from "./types";

type DateRule = {
  pattern: RegExp;
  resolve: (match: RegExpExecArray, today: string) => string | undefined;
};

const boundaryStart = "(?<![\\p{L}\\p{M}\\p{N}_@#/-])";
const boundaryEnd = "(?![\\p{L}\\p{M}\\p{N}_/-])";
const pattern = (source: string) =>
  new RegExp(`${boundaryStart}(?:${source})${boundaryEnd}`, "gu");
const weekdayMap = new Map(
  weekdayWords.flatMap((words, day) =>
    words.map((word) => [normalizeForMatch(word), day] as const),
  ),
);
const monthMap = new Map(
  monthWords.flatMap((words, month) =>
    words.map((word) => [normalizeForMatch(word), month + 1] as const),
  ),
);
const weekdays = wordAlternatives(weekdayWords.flat());
const months = wordAlternatives(monthWords.flat());

function nextSunday(today: string): string {
  return addCalendarDays(today, 7 - calendarWeekday(today));
}

function explicitDate(
  day: number,
  month: number,
  year: number | undefined,
  today: string,
): string | undefined {
  if (year !== undefined) return calendarDateFromParts(year, month, day);
  // February 29 can have an eight-year gap over a Gregorian century boundary.
  const firstYear = Number(today.slice(0, 4));
  for (
    let candidateYear = firstYear;
    candidateYear <= Math.min(firstYear + 8, 9999);
    candidateYear++
  ) {
    try {
      const candidate = calendarDateFromParts(candidateYear, month, day);
      if (candidate >= today) return candidate;
    } catch {
      // Invalid day/month combinations never roll into the following month.
    }
  }
}

function namedDate(
  match: RegExpExecArray,
  day: number,
  month: number,
  today: string,
): string | undefined {
  const remaining = match.input.slice(match.index + match[0].length);
  const preceding = match.input.slice(0, match.index);
  // Optional years must not let "29 oct 20266" backtrack into "29 oct".
  // An adjacent clock expression is separate syntax, not a malformed year.
  const clockSuffix =
    /^\s+\d{1,2}(?::\d{2}(?:\s*(?:am|pm|العصر|الصبح|الصباح|المساء))?|\s*(?:am|pm|العصر|الصبح|الصباح|المساء))(?![\p{L}\p{M}\p{N}_:])/u;
  if (/^(?:\s+|[.\/-])\d/u.test(remaining) && !clockSuffix.test(remaining))
    return undefined;
  // Prevent the opposite month/day grammar from salvaging "oct 26" out of
  // "29 oct 26". A preceding introduced time remains a separate expression.
  if (
    /(?<![\p{L}\p{M}\p{N}_:\/-])\d+\s+$/u.test(preceding) &&
    !/(?<![\p{L}\p{M}\p{N}_])(?:at|الساعه)\s+\d{1,2}\s+$/u.test(preceding)
  )
    return undefined;
  return explicitDate(
    day,
    month,
    match[3] === undefined ? undefined : Number(match[3]),
    today,
  );
}

const rules: DateRule[] = [
  {
    pattern: pattern(wordAlternatives(relativeDateWords.afterTomorrow)),
    resolve: (_match, today) => addCalendarDays(today, 2),
  },
  {
    pattern: pattern(wordAlternatives(relativeDateWords.today)),
    resolve: (_match, today) => today,
  },
  {
    pattern: pattern(wordAlternatives(relativeDateWords.tomorrow)),
    resolve: (_match, today) => addCalendarDays(today, 1),
  },
  {
    pattern: pattern(wordAlternatives(relativeDateWords.endOfWeek)),
    resolve: (_match, today) => endOfWorkWeek(today),
  },
  {
    pattern: pattern(wordAlternatives(relativeDateWords.nextWeek)),
    resolve: (_match, today) => nextSunday(today),
  },
  {
    pattern: pattern(
      `(?:next\\s+(${weekdays})|(?:يوم\\s+)?(${weekdays})\\s+(?:الجاي|القادم))`,
    ),
    resolve: (match, today) =>
      addCalendarDays(
        nextSunday(today),
        weekdayMap.get((match[1] ?? match[2]).replace(/\s+/g, " "))!,
      ),
  },
  {
    pattern: pattern(`(?:يوم\\s+)?(${weekdays})`),
    resolve: (match, today) =>
      addCalendarDays(
        today,
        (weekdayMap.get(match[1])! - calendarWeekday(today) + 7) % 7,
      ),
  },
  {
    pattern: pattern("in\\s+(\\d+)\\s*(days?|d|weeks?|w)"),
    resolve: (match, today) =>
      addCalendarDays(
        today,
        Number(match[1]) * (match[2].startsWith("w") ? 7 : 1),
      ),
  },
  {
    pattern: pattern("بعد\\s+(\\d+)\\s+(ايام|يوم|اسابيع|اسبوع)"),
    resolve: (match, today) =>
      addCalendarDays(
        today,
        Number(match[1]) * (match[2].startsWith("اس") ? 7 : 1),
      ),
  },
  {
    pattern: pattern("بعد\\s+يومين"),
    resolve: (_match, today) => addCalendarDays(today, 2),
  },
  {
    pattern: pattern("بعد\\s+اسبوعين"),
    resolve: (_match, today) => addCalendarDays(today, 14),
  },
  {
    pattern: pattern("(?<!\\d\\.)(\\d{1,2})([/\\-])(\\d{1,2})(?:\\2(\\d{4}))?"),
    resolve: (match, today) =>
      explicitDate(
        Number(match[1]),
        Number(match[3]),
        match[4] === undefined ? undefined : Number(match[4]),
        today,
      ),
  },
  {
    pattern: pattern(`(\\d{1,2})\\s+(${months})(?:\\s+(\\d{4}))?`),
    resolve: (match, today) =>
      namedDate(
        match,
        Number(match[1]),
        monthMap.get(match[2].replace(/\s+/g, " "))!,
        today,
      ),
  },
  {
    pattern: pattern(`(${months})\\s+(\\d{1,2})(?:\\s+(\\d{4}))?`),
    resolve: (match, today) =>
      namedDate(
        match,
        Number(match[2]),
        monthMap.get(match[1].replace(/\s+/g, " "))!,
        today,
      ),
  },
];

/** All nonoverlapping valid dates, longest first at a shared start, in source order. */
export function findDates(text: string, today: string): CaptureExpression[] {
  calendarWeekday(today); // Reject an invalid context even when there is no date.
  const matches: CaptureExpression[] = [];
  for (const rule of rules) {
    rule.pattern.lastIndex = 0;
    for (const match of text.matchAll(rule.pattern)) {
      try {
        const value = rule.resolve(match, today);
        if (value)
          matches.push({
            start: match.index,
            end: match.index + match[0].length,
            value,
          });
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        // Invalid typed dates and out-of-range offsets stay ordinary title text.
      }
    }
  }
  matches.sort((a, b) => a.start - b.start || b.end - a.end);
  const result: CaptureExpression[] = [];
  for (const match of matches)
    if (!result.length || match.start >= result[result.length - 1].end)
      result.push(match);
  return result;
}
