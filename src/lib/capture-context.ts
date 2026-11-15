import { z } from "zod";
import { calendarDateToStorage, todayInBusinessTz } from "./time";

const text = z.string().refine((value) => !value.includes("\u0000"));
const identifier = text.trim().min(1);
const date = z.string().refine((value) => {
  try {
    calendarDateToStorage(value);
    return true;
  } catch {
    return false;
  }
});
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
// Browser timers clamp delays above signed 32-bit milliseconds to about 1 ms.
export const captureUndoWindowSecondsSchema = count.max(
  Math.floor(2_147_483_647 / 1000),
);
export const captureContextUserSchema = z
  .object({
    id: identifier,
    nameEn: text,
    nameAr: text.nullable(),
    workloadCount: count.nullable(),
  })
  .strict();
export const captureContextProjectSchema = z
  .object({ id: identifier, name: text, status: z.literal("ACTIVE") })
  .strict();
export const captureContextDtoSchema = z
  .object({
    currentUserId: identifier,
    now: z.iso.datetime(),
    today: date,
    users: z.array(captureContextUserSchema),
    projects: z.array(captureContextProjectSchema),
    holidays: z.array(date),
    undoWindowSeconds: captureUndoWindowSecondsSchema,
  })
  .strict()
  .superRefine((value, context) => {
    try {
      if (todayInBusinessTz(new Date(value.now)) !== value.today)
        context.addIssue({
          code: "custom",
          path: ["today"],
          message: "Business date must match the supplied instant.",
        });
    } catch {
      context.addIssue({
        code: "custom",
        path: ["now"],
        message: "Expected a supported business instant.",
      });
    }
    if (!value.users.some((user) => user.id === value.currentUserId))
      context.addIssue({
        code: "custom",
        path: ["currentUserId"],
        message: "The active actor must be a lookup candidate.",
      });
    for (const field of ["users", "projects"] as const) {
      const ids = value[field].map(({ id }) => id);
      if (new Set(ids).size !== ids.length)
        context.addIssue({
          code: "custom",
          path: [field],
          message: "Lookup identifiers must be unique.",
        });
    }
    if (new Set(value.holidays).size !== value.holidays.length)
      context.addIssue({
        code: "custom",
        path: ["holidays"],
        message: "Holiday dates must be unique.",
      });
  });

export type CaptureContextDto = z.infer<typeof captureContextDtoSchema>;
export type CaptureContextUser = z.infer<typeof captureContextUserSchema>;
export type CaptureContextProject = z.infer<typeof captureContextProjectSchema>;
