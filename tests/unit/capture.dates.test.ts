import { describe, expect, test } from "vitest";

import { findDates } from "../../src/lib/capture/dates";
import { normalizeForMatch } from "../../src/lib/capture/normalize";
import {
  addCalendarDays,
  calendarDateFromParts,
  calendarWeekday,
} from "../../src/lib/time";

const today = "2026-10-28";
const dates = (input: string, date = today) =>
  findDates(normalizeForMatch(input), date);

describe("capture date expressions", () => {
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
    ["in 3 days", "2026-10-31"],
    ["in 2d", "2026-10-30"],
    ["in 1 day", "2026-10-29"],
    ["in 2 weeks", "2026-11-11"],
    ["in 2w", "2026-11-11"],
    ["in 1 week", "2026-11-04"],
    ["بعد 3 أيام", "2026-10-31"],
    ["بعد يومين", "2026-10-30"],
    ["بعد أسبوعين", "2026-11-11"],
    ["بعد 3 أسابيع", "2026-11-18"],
    ["بعد ١ يوم", "2026-10-29"],
    ["بعد ۱ اسبوع", "2026-11-04"],
    ["in 0 days", "2026-10-28"],
    ["29/10", "2026-10-29"],
    ["29-10", "2026-10-29"],
    ["29/10/2026", "2026-10-29"],
    ["29-10-2026", "2026-10-29"],
    ["٢٩/١٠", "2026-10-29"],
    ["۲۹/۱۰", "2026-10-29"],
    ["29 oct", "2026-10-29"],
    ["oct 29", "2026-10-29"],
    ["29 أكتوبر", "2026-10-29"],
    ["29 اكتوبر", "2026-10-29"],
    ["29 تشرين الأول", "2026-10-29"],
    ["29 OCTOBER 2027", "2027-10-29"],
    ["october 29 2027", "2027-10-29"],
    ["28/10", "2026-10-28"],
    ["27/10", "2027-10-27"],
    ["1/1", "2027-01-01"],
    ["1 jan", "2027-01-01"],
    ["1 كانون الثاني", "2027-01-01"],
    ["1 شباط", "2027-02-01"],
    ["1 آذار", "2027-03-01"],
    ["1 نيسان", "2027-04-01"],
    ["1 أيار", "2027-05-01"],
    ["1 حزيران", "2027-06-01"],
    ["1 تموز", "2027-07-01"],
    ["1 آب", "2027-08-01"],
    ["1 أيلول", "2027-09-01"],
    ["1 تشرين الثاني", "2026-11-01"],
    ["1 كانون الأول", "2026-12-01"],
    ["sunday", "2026-11-01"],
    ["mon", "2026-11-02"],
    ["tuesday", "2026-11-03"],
    ["wed", "2026-10-28"],
    ["thursday", "2026-10-29"],
    ["fri", "2026-10-30"],
    ["saturday", "2026-10-31"],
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
    ["next friday", "2026-11-06"],
    ["الخميس الجاي", "2026-11-05"],
    ["يوم الخميس القادم", "2026-11-05"],
  ])("resolves %s", (input, expected) => {
    expect(dates(input)).toEqual([
      { start: 0, end: normalizeForMatch(input).length, value: expected },
    ]);
  });

  test.each([
    ["2026-10-29", "thursday", "2026-10-29"],
    ["2026-10-29", "next thursday", "2026-11-05"],
    ["2026-10-30", "next thursday", "2026-11-05"],
    ["2026-10-31", "next thursday", "2026-11-05"],
    ["2026-11-01", "next thursday", "2026-11-12"],
    ["2026-10-30", "eow", "2026-11-05"],
    ["2026-10-31", "this week", "2026-11-05"],
    ["2026-10-30", "next week", "2026-11-01"],
    ["2026-11-01", "next week", "2026-11-08"],
    ["2026-12-31", "tomorrow", "2027-01-01"],
    ["2026-10-28", "29 feb", "2028-02-29"],
    ["2096-03-01", "29/2", "2104-02-29"],
    ["2024-02-29", "29/2", "2024-02-29"],
    ["2026-10-28", "29/2/2024", "2024-02-29"],
    ["9999-10-28", "1/12", "9999-12-01"],
    ["0001-01-01", "2/1", "0001-01-02"],
  ])("anchors %s / %s", (date, input, expected) => {
    expect(dates(input, date).map((match) => match.value)).toEqual([expected]);
  });

  test.each([
    "31/02",
    "29/02/2026",
    "31 april",
    "0/10",
    "32/10",
    "10/0",
    "10/13",
    "29/10/0000",
    "29/10/10000",
    "29/10/26",
    "29/10-2026",
    "2026-10-29",
    "129/10",
    "1.29/10",
    "29/10/2026/2",
    "https://29/10",
    "29/10abc",
    "todayish",
    "sundayplan",
    "غداا",
    "@today",
    "#tomorrow",
    "label_29/10",
    "in -3 days",
    "in 1.5 days",
    "in 99999999999999999999999999 days",
    "29",
  ])("retains invalid or embedded text: %s", (input) => {
    expect(dates(input)).toEqual([]);
  });

  test("returns multiple valid dates in source order without inner alternatives", () => {
    const input = "tomorrow and day after tomorrow, next thursday";
    const result = dates(input);
    expect(result.map((match) => input.slice(match.start, match.end))).toEqual([
      "tomorrow",
      "day after tomorrow",
      "next thursday",
    ]);
    expect(result.map((match) => match.value)).toEqual([
      "2026-10-29",
      "2026-10-30",
      "2026-11-05",
    ]);
  });

  test("matches flexible whitespace inside expressions", () => {
    expect(dates("next\n  thursday")[0].value).toBe("2026-11-05");
    expect(dates("29 تشرين\tالأول")[0].value).toBe("2026-10-29");
  });

  test("keeps the source order when two month names share a first word", () => {
    const input = normalizeForMatch("٢٩ تشرين الأول، ١ تشرين الثاني و nov 3");
    expect(
      findDates(input, today).map(({ start, end, value }) => [
        input.slice(start, end),
        value,
      ]),
    ).toEqual([
      ["29 تشرين الاول", "2026-10-29"],
      ["1 تشرين الثاني", "2026-11-01"],
      ["nov 3", "2026-11-03"],
    ]);
  });

  test.each([
    "29 oct 20266",
    "29 oct 26",
    "oct 29 26",
    "29 oct 2026-10-29",
    "oct 29 2026/10/29",
    "29 oct 2026.5",
    "oct 29 2026 2027",
    "29 oct 2026word",
    "29 october 202",
    "october 29 10000",
    "٢٩ أكتوبر ٢٦",
    "٢٩ تشرين الأول ٢٠٢٦٦",
    "أكتوبر ٢٩ ٢٠٢٦-١٠-٢٩",
    "تشرين الأول ٢٩ ٢٠٢٦/١٠/٢٩",
    "29/10/20266",
    "29-10-26",
  ])("does not salvage a prefix of malformed date %s", (input) => {
    expect(dates(input)).toEqual([]);
  });

  test.each([
    ["29 oct 4pm", "29 oct", "2026-10-29"],
    ["oct 29 4pm", "oct 29", "2026-10-29"],
    ["oct 29 16:00", "oct 29", "2026-10-29"],
    ["29 oct 16:00", "29 oct", "2026-10-29"],
    ["29 oct 2027 4:30pm", "29 oct 2027", "2027-10-29"],
    ["oct 29 2027 9am", "oct 29 2027", "2027-10-29"],
    ["٢٩ أكتوبر ٤ المساء", "29 اكتوبر", "2026-10-29"],
    ["تشرين الأول ٢٩ ٢٠٢٧ ٩ الصبح", "تشرين الاول 29 2027", "2027-10-29"],
    ["29 oct 2027, revised estimate", "29 oct 2027", "2027-10-29"],
    ["at 4 oct 29", "oct 29", "2026-10-29"],
    ["16:00 oct 29", "oct 29", "2026-10-29"],
    ["الساعة ٤ أكتوبر ٢٩", "اكتوبر 29", "2026-10-29"],
  ])("allows a clock or normal text after %s", (input, token, expected) => {
    const normalized = normalizeForMatch(input);
    const result = dates(input);
    expect(result).toHaveLength(1);
    expect(normalized.slice(result[0].start, result[0].end)).toBe(token);
    expect(result[0].value).toBe(expected);
  });

  test("out-of-range typed results stay text", () => {
    expect(dates("tomorrow", "9999-12-31")).toEqual([]);
    expect(dates("1/1", "9999-12-31")).toEqual([]);
    expect(dates("29/2", "9999-12-31")).toEqual([]);
  });

  test("rejects invalid context dates even without expressions", () => {
    expect(() => dates("plain text", "2026-02-30")).toThrow(RangeError);
  });
});

describe("additional calendar helpers", () => {
  test("uses calendar days across weekend and leap boundaries", () => {
    expect(addCalendarDays("2026-10-29", 2)).toBe("2026-10-31");
    expect(addCalendarDays("2024-03-01", -1)).toBe("2024-02-29");
    expect(addCalendarDays("0001-01-01", 0)).toBe("0001-01-01");
    expect(calendarWeekday("2026-11-01")).toBe(0);
    expect(calendarDateFromParts(2024, 2, 29)).toBe("2024-02-29");
  });

  test.each([
    Number.NaN,
    Number.POSITIVE_INFINITY,
    1.5,
    Number.MAX_SAFE_INTEGER + 1,
  ])("rejects invalid calendar offset %s", (value) => {
    expect(() => addCalendarDays(today, value)).toThrow(RangeError);
  });

  test("refuses invalid fields and calendar overflow", () => {
    expect(() => calendarDateFromParts(2026, 2, 29)).toThrow(RangeError);
    expect(() => calendarDateFromParts(Number.NaN, 2, 1)).toThrow(RangeError);
    expect(() => addCalendarDays("9999-12-31", 1)).toThrow(RangeError);
    expect(() => addCalendarDays("0001-01-01", -1)).toThrow(RangeError);
    expect(() => addCalendarDays(today, Number.MAX_SAFE_INTEGER)).toThrow(
      RangeError,
    );
  });
});
