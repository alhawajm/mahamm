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
  words?: readonly string[];
  digits?: true;
};

const boundaryStart = "(?<![\\p{L}\\p{M}\\p{N}_@#/-])";
const boundaryEnd = "(?![\\p{L}\\p{M}\\p{N}_/-])";
const pattern = (source: string) =>
  new RegExp(`${boundaryStart}(?:${source})${boundaryEnd}`, "gu");
const wordTokens = /[\p{L}\p{M}]+/gu;
function firstWords(aliases: readonly string[]): string[] | undefined {
  const words: string[] = [];
  for (const alias of aliases) {
    const first = normalizeForMatch(alias).match(wordTokens)?.[0];
    if (!first) return undefined;
    words.push(first);
  }
  return words;
}
const phrase = (
  aliases: readonly string[],
  resolve: DateRule["resolve"],
): DateRule => ({
  pattern: pattern(wordAlternatives(aliases)),
  resolve,
  words: firstWords(aliases),
});
const weekdayMap = new Map(
  weekdayWords.flatMap((words, day) =>
    words.map((word) => [normalizeForMatch(word), day] as const),
  ),
);
const weekdays = wordAlternatives(weekdayWords.flat());
const weekdayCues = firstWords(weekdayWords.flat());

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
    match[2] === undefined ? undefined : Number(match[2]),
    today,
  );
}

const namedMonthRules = monthWords.flatMap((aliases, index): DateRule[] => {
  const month = index + 1;
  const words = firstWords(aliases);
  const names = wordAlternatives(aliases);
  const forms = [`(\\d{1,2})\\s+(?:${names})`, `(?:${names})\\s+(\\d{1,2})`];
  return forms.map((form) => ({
    digits: true,
    words,
    pattern: pattern(`${form}(?:\\s+(\\d{4}))?`),
    resolve: (match, today) => namedDate(match, Number(match[1]), month, today),
  }));
});

const rules: DateRule[] = [
  phrase(relativeDateWords.afterTomorrow, (_match, today) =>
    addCalendarDays(today, 2),
  ),
  phrase(relativeDateWords.today, (_match, today) => today),
  phrase(relativeDateWords.tomorrow, (_match, today) =>
    addCalendarDays(today, 1),
  ),
  phrase(relativeDateWords.endOfWeek, (_match, today) => endOfWorkWeek(today)),
  phrase(relativeDateWords.nextWeek, (_match, today) => nextSunday(today)),
  {
    words: weekdayCues,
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
    words: weekdayCues,
    pattern: pattern(`(?:يوم\\s+)?(${weekdays})`),
    resolve: (match, today) =>
      addCalendarDays(
        today,
        (weekdayMap.get(match[1])! - calendarWeekday(today) + 7) % 7,
      ),
  },
  {
    digits: true,
    words: ["in"],
    pattern: pattern("in\\s+(\\d+)\\s*(days?|d|weeks?|w)"),
    resolve: (match, today) =>
      addCalendarDays(
        today,
        Number(match[1]) * (match[2].startsWith("w") ? 7 : 1),
      ),
  },
  {
    digits: true,
    words: ["بعد"],
    pattern: pattern("بعد\\s+(\\d+)\\s+(ايام|يوم|اسابيع|اسبوع)"),
    resolve: (match, today) =>
      addCalendarDays(
        today,
        Number(match[1]) * (match[2].startsWith("اس") ? 7 : 1),
      ),
  },
  phrase(["بعد يومين"], (_match, today) => addCalendarDays(today, 2)),
  phrase(["بعد اسبوعين"], (_match, today) => addCalendarDays(today, 14)),
  {
    digits: true,
    pattern: pattern("(?<!\\d\\.)(\\d{1,2})([/\\-])(\\d{1,2})(?:\\2(\\d{4}))?"),
    resolve: (match, today) =>
      explicitDate(
        Number(match[1]),
        Number(match[3]),
        match[4] === undefined ? undefined : Number(match[4]),
        today,
      ),
  },
  ...namedMonthRules,
];

/** All nonoverlapping valid dates, longest first at a shared start, in source order. */
export function findDates(text: string, today: string): CaptureExpression[] {
  calendarWeekday(today); // Reject an invalid context even when there is no date.
  // Only run grammars whose required words or digits can occur in this text.
  // The actual matching boundaries and precedence are still decided by the rules.
  const words = new Set(text.match(wordTokens));
  const hasDigits = /\d/u.test(text);
  const matches: CaptureExpression[] = [];
  for (const rule of rules) {
    if (rule.digits && !hasDigits) continue;
    if (rule.words && !rule.words.some((word) => words.has(word))) continue;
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
