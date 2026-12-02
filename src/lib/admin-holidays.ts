import { z } from "zod";
import { taskDateSchema } from "./tasks";

const storedName = z.string().refine((value) => !value.includes("\u0000"));
export const adminHolidaySchema = z.strictObject({
  date: taskDateSchema,
  nameEn: storedName,
  nameAr: storedName,
});

export const adminHolidayNameLimit = 100;
const newName = z
  .string()
  .trim()
  .normalize()
  .min(1)
  .max(adminHolidayNameLimit)
  .refine((value) => !/\p{Cc}/u.test(value) && /[\p{L}\p{N}]/u.test(value));

export const adminHolidayInputSchema = adminHolidaySchema.extend({
  nameEn: newName,
  nameAr: newName,
});

export const adminHolidayUpdateSchema = z.strictObject({
  previous: adminHolidaySchema,
  updated: adminHolidayInputSchema,
});

export const adminHolidaysSchema = z.strictObject({
  holidays: z.array(adminHolidaySchema),
});

export type AdminHoliday = z.infer<typeof adminHolidaySchema>;
export type AdminHolidayUpdate = z.infer<typeof adminHolidayUpdateSchema>;
export type AdminHolidays = z.infer<typeof adminHolidaysSchema>;
