import { TZDate, tzOffset } from "@date-fns/tz";
import { addDays } from "date-fns/addDays";
import { differenceInCalendarDays } from "date-fns/differenceInCalendarDays";
import { getDay } from "date-fns/getDay";

export const BUSINESS_TZ = "Asia/Bahrain";

type HolidayDates = ReadonlyMap<string, TZDate>;

function calendarDate(value: string): TZDate {
  const parts =
    typeof value === "string" && /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!parts || Number(parts[1]) === 0)
    throw new RangeError(
      "Expected a calendar date in YYYY-MM-DD, years 0001–9999.",
    );

  // An explicit UTC ISO string avoids both host time zones and Date's 1900 offset
  // for numeric constructor years 0–99. This is a date-only arithmetic surrogate.
  const result = new TZDate(`${value}T00:00:00.000Z`, "UTC");
  if (
    !Number.isFinite(result.getTime()) ||
    result.getUTCFullYear() !== Number(parts[1]) ||
    result.getUTCMonth() + 1 !== Number(parts[2]) ||
    result.getUTCDate() !== Number(parts[3])
  )
    throw new RangeError("Expected a real Gregorian calendar date.");
  return result;
}

function calendarString(value: Date): string {
  const year = value.getFullYear();
  if (!Number.isFinite(year) || year < 1 || year > 9999)
    throw new RangeError("Calendar result is outside years 0001–9999.");
  return `${String(year).padStart(4, "0")}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}

/** PostgreSQL date columns use a UTC midnight surrogate, never a local instant. */
export function calendarDateToStorage(value: string): Date {
  return new Date(calendarDate(value).getTime());
}

/** Read a date column using UTC fields, independently of the execution host. */
export function calendarDateFromStorage(value: Date): string {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime()))
    throw new RangeError("Expected a valid stored calendar date.");
  return calendarString(new TZDate(value.getTime(), "UTC"));
}

function holidayDates(holidays: ReadonlySet<string>): HolidayDates {
  return new Map([...holidays].map((value) => [value, calendarDate(value)]));
}

function isWorkingCalendarDate(date: TZDate, holidays: HolidayDates): boolean {
  return getDay(date) <= 4 && !holidays.has(calendarString(date));
}

function countWorkingDates(
  a: TZDate,
  b: TZDate,
  holidays: HolidayDates,
): number {
  const days = differenceInCalendarDays(b, a);
  let count = Math.floor(days / 7) * 5;
  const startDay = getDay(a);
  for (let offset = 1; offset <= days % 7; offset++)
    if ((startDay + offset) % 7 <= 4) count++;

  const first = calendarString(a);
  const last = calendarString(b);
  for (const [value, holiday] of holidays)
    if (first < value && value <= last && getDay(holiday) <= 4) count--;
  return count;
}

/** The business calendar date of an explicitly supplied instant. */
export function todayInBusinessTz(now: Date): string {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()))
    throw new RangeError("Expected a valid Date instant.");
  return calendarString(new TZDate(now.getTime(), BUSINESS_TZ));
}

export function isWorkingDay(
  date: string,
  holidays: ReadonlySet<string>,
): boolean {
  return isWorkingCalendarDate(calendarDate(date), holidayDates(holidays));
}

export function snapToPreviousWorkingDay(
  date: string,
  holidays: ReadonlySet<string>,
): string {
  return isWorkingDay(date, holidays)
    ? date
    : addWorkingDays(date, -1, holidays);
}

/** Calendar offsets do not skip weekends or holidays. */
export function addCalendarDays(date: string, days: number): string {
  if (!Number.isSafeInteger(days))
    throw new RangeError("Calendar-day amount must be a safe integer.");
  return calendarString(addDays(calendarDate(date), days));
}

/** Sunday = 0, Saturday = 6, independent of the execution host's time zone. */
export function calendarWeekday(date: string): number {
  return getDay(calendarDate(date));
}

/** Construct and validate a Gregorian date without normalizing invalid fields. */
export function calendarDateFromParts(
  year: number,
  month: number,
  day: number,
): string {
  if (![year, month, day].every(Number.isSafeInteger))
    throw new RangeError("Calendar fields must be safe integers.");
  const value = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return calendarString(calendarDate(value));
}

/** Count working dates after a through b, requiring a <= b. */
export function workingDaysBetween(
  a: string,
  b: string,
  holidays: ReadonlySet<string>,
): number {
  const first = calendarDate(a);
  const last = calendarDate(b);
  const validatedHolidays = holidayDates(holidays);
  if (a > b)
    throw new RangeError("Working-day interval must be ordered a <= b.");
  return countWorkingDates(first, last, validatedHolidays);
}

/** Move by signed working days, excluding the starting date in either direction. */
export function addWorkingDays(
  date: string,
  n: number,
  holidays: ReadonlySet<string>,
): string {
  const start = calendarDate(date);
  const validatedHolidays = holidayDates(holidays);
  if (!Number.isSafeInteger(n))
    throw new RangeError("Working-day amount must be a safe integer.");
  if (n === 0) return date;

  const direction = n > 0 ? 1 : -1;
  const boundary = calendarDate(direction === 1 ? "9999-12-31" : "0001-01-01");
  const available =
    direction === 1
      ? countWorkingDates(start, boundary, validatedHolidays)
      : countWorkingDates(boundary, start, validatedHolidays) +
        Number(isWorkingCalendarDate(boundary, validatedHolidays)) -
        Number(isWorkingCalendarDate(start, validatedHolidays));
  if (Math.abs(n) > available)
    throw new RangeError("Working-day result is outside years 0001–9999.");

  let result = start;
  let remaining = Math.abs(n);
  while (remaining > 0) {
    result = addDays(result, direction);
    if (isWorkingCalendarDate(result, validatedHolidays)) remaining--;
  }
  return calendarString(result);
}

function workWeekStart(date: TZDate): TZDate {
  const day = getDay(date);
  return addDays(date, day <= 4 ? -day : 7 - day);
}

export function startOfWorkWeek(date: string): string {
  return calendarString(workWeekStart(calendarDate(date)));
}

export function endOfWorkWeek(date: string): string {
  return calendarString(addDays(workWeekStart(calendarDate(date)), 4));
}

/** Resolve a business date and optional HH:mm to a UTC-storable instant. */
export function deadlineInstant(
  dueDate: string,
  dueTime?: string | null,
): Date {
  const date = calendarDate(dueDate);
  const time = dueTime ?? "23:59";
  if (
    typeof time !== "string" ||
    time.length !== 5 ||
    !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)
  )
    throw new RangeError("Expected a business time in HH:mm.");
  const [hours, minutes] = time.split(":").map(Number);

  date.setUTCHours(hours, minutes, 0, 0);
  // Resolve wall-clock fields without numeric-year constructors or zoned setters,
  // which can lose historical sub-minute offsets in early years.
  const candidate = new Date(
    date.getTime() - Math.round(tzOffset(BUSINESS_TZ, date) * 60_000),
  );
  const resolved = new Date(
    date.getTime() - Math.round(tzOffset(BUSINESS_TZ, candidate) * 60_000),
  );
  if (
    resolved.getTime() +
      Math.round(tzOffset(BUSINESS_TZ, resolved) * 60_000) !==
    date.getTime()
  )
    throw new RangeError(
      "The business time does not exist on this calendar date.",
    );
  return resolved;
}
