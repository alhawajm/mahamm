import { tzOffset } from "@date-fns/tz";

export const BUSINESS_TZ = "Asia/Bahrain";

const millisecondsPerDay = 86_400_000;
type HolidayDates = ReadonlyMap<string, Date>;

function calendarDate(value: string): Date {
  const parts =
    typeof value === "string" && /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!parts || Number(parts[1]) === 0)
    throw new RangeError(
      "Expected a calendar date in YYYY-MM-DD, years 0001–9999.",
    );

  // An explicit UTC ISO string avoids both host time zones and Date's 1900 offset
  // for numeric constructor years 0–99. This is a date-only arithmetic surrogate.
  const result = new Date(`${value}T00:00:00.000Z`);
  if (
    !Number.isFinite(result.getTime()) ||
    result.getUTCFullYear() !== Number(parts[1]) ||
    result.getUTCMonth() + 1 !== Number(parts[2]) ||
    result.getUTCDate() !== Number(parts[3])
  )
    throw new RangeError("Expected a real Gregorian calendar date.");
  return result;
}

function calendarString(year: number, month: number, day: number): string {
  if (!Number.isFinite(year) || year < 1 || year > 9999)
    throw new RangeError("Calendar result is outside years 0001–9999.");
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function utcCalendarString(date: Date): string {
  return calendarString(
    date.getUTCFullYear(),
    date.getUTCMonth() + 1,
    date.getUTCDate(),
  );
}

function shiftCalendarDays(utcMidnight: Date, days: number): Date {
  return new Date(utcMidnight.getTime() + days * millisecondsPerDay);
}

/** PostgreSQL date columns use a UTC midnight surrogate, never a local instant. */
export function calendarDateToStorage(value: string): Date {
  return calendarDate(value);
}

/** Read a date column using UTC fields, independently of the execution host. */
export function calendarDateFromStorage(value: Date): string {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime()))
    throw new RangeError("Expected a valid stored calendar date.");
  return utcCalendarString(value);
}

function holidayDates(holidays: ReadonlySet<string>): HolidayDates {
  return new Map([...holidays].map((value) => [value, calendarDate(value)]));
}

function isWorkingCalendarDate(date: Date, holidays: HolidayDates): boolean {
  return date.getUTCDay() <= 4 && !holidays.has(utcCalendarString(date));
}

function countWorkingDates(a: Date, b: Date, holidays: HolidayDates): number {
  const days = (b.getTime() - a.getTime()) / millisecondsPerDay;
  let count = Math.floor(days / 7) * 5;
  const startDay = a.getUTCDay();
  for (let offset = 1; offset <= days % 7; offset++)
    if ((startDay + offset) % 7 <= 4) count++;

  const first = utcCalendarString(a);
  const last = utcCalendarString(b);
  for (const [value, holiday] of holidays)
    if (first < value && value <= last && holiday.getUTCDay() <= 4) count--;
  return count;
}

/** The business calendar date of an explicitly supplied instant. */
export function todayInBusinessTz(now: Date): string {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()))
    throw new RangeError("Expected a valid Date instant.");
  const offset = Math.round(tzOffset(BUSINESS_TZ, now) * 60_000);
  // Read the Bahrain calendar fields from the offset-adjusted UTC surrogate.
  return utcCalendarString(new Date(now.getTime() + offset));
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
  return utcCalendarString(shiftCalendarDays(calendarDate(date), days));
}

/** Sunday = 0, Saturday = 6, independent of the execution host's time zone. */
export function calendarWeekday(date: string): number {
  return calendarDate(date).getUTCDay();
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
  calendarDate(value);
  return value;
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
    result = shiftCalendarDays(result, direction);
    if (isWorkingCalendarDate(result, validatedHolidays)) remaining--;
  }
  return utcCalendarString(result);
}

function workWeekStart(date: Date): Date {
  const day = date.getUTCDay();
  return shiftCalendarDays(date, day <= 4 ? -day : 7 - day);
}

export function startOfWorkWeek(date: string): string {
  return utcCalendarString(workWeekStart(calendarDate(date)));
}

export function endOfWorkWeek(date: string): string {
  return utcCalendarString(
    shiftCalendarDays(workWeekStart(calendarDate(date)), 4),
  );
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
