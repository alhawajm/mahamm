import { deadlineInstant } from "./time";

export const defaultQuietHours = { start: "19:00", end: "07:00" } as const;

export function isTimeOfDay(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length === 5 &&
    /^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(value)
  );
}

/** Held work becomes eligible at the end of quiet hours on a working day. */
export function canDeliverHeldPush(
  date: string,
  now: Date,
  quietStart: string,
  quietEnd: string,
): boolean {
  if (!isTimeOfDay(quietStart) || !isTimeOfDay(quietEnd)) return false;
  if (quietStart === quietEnd) return true;
  if (now < deadlineInstant(date, quietEnd)) return false;
  return quietStart < quietEnd || now < deadlineInstant(date, quietStart);
}
