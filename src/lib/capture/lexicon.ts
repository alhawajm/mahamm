import { normalizeForMatch } from "./normalize";

/** Add local spellings here; both language lists are matched in either locale. */
export const relativeDateWords = {
  today: ["today", "tod", "اليوم"],
  tomorrow: ["tomorrow", "tmrw", "tmr", "بكرة", "بكره", "غدا", "غداً", "باچر"],
  afterTomorrow: ["day after tomorrow", "بعد بكرة", "بعد غد"],
  endOfWeek: [
    "eow",
    "end of week",
    "this week",
    "آخر الأسبوع",
    "نهاية الأسبوع",
    "هالأسبوع",
  ],
  nextWeek: ["next week", "الأسبوع الجاي", "الأسبوع القادم"],
} as const;

export const weekdayWords = [
  ["sunday", "sun", "الأحد"],
  ["monday", "mon", "الاثنين", "الإثنين"],
  ["tuesday", "tue", "الثلاثاء"],
  ["wednesday", "wed", "الأربعاء"],
  ["thursday", "thu", "الخميس"],
  ["friday", "fri", "الجمعة"],
  ["saturday", "sat", "السبت"],
] as const;

export const monthWords = [
  ["january", "jan", "يناير", "كانون الثاني"],
  ["february", "feb", "فبراير", "شباط"],
  ["march", "mar", "مارس", "آذار"],
  ["april", "apr", "أبريل", "ابريل", "نيسان"],
  ["may", "مايو", "أيار"],
  ["june", "jun", "يونيو", "حزيران"],
  ["july", "jul", "يوليو", "تموز"],
  ["august", "aug", "أغسطس", "اغسطس", "آب"],
  ["september", "sep", "سبتمبر", "أيلول"],
  ["october", "oct", "أكتوبر", "اكتوبر", "تشرين الأول"],
  ["november", "nov", "نوفمبر", "تشرين الثاني"],
  ["december", "dec", "ديسمبر", "كانون الأول"],
] as const;

/** Longest aliases go first so multiword dates cannot become shorter tokens. */
export function wordAlternatives(words: readonly string[]): string {
  return [...new Set(words.map(normalizeForMatch))]
    .sort((a, b) => b.length - a.length)
    .map((word) =>
      word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"),
    )
    .join("|");
}
