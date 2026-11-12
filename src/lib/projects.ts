import { z } from "zod";
import { calendarDateFromParts } from "./time";
import { taskDtoSchema } from "./tasks";

const text = z.string().refine((value) => !value.includes("\u0000"));
export const projectIdentifierSchema = text.trim().min(1);
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    try {
      const [year, month, day] = value.split("-").map(Number);
      return calendarDateFromParts(year, month, day) === value;
    } catch {
      return false;
    }
  });
const type = z.enum(["STANDARD", "EVENT"]);
const fields = {
  name: text.trim().min(1),
  description: text.nullable(),
  ownerId: projectIdentifierSchema,
  departmentIds: z
    .array(projectIdentifierSchema)
    .refine((ids) => new Set(ids).size === ids.length),
  type,
  eventDate: date.nullable(),
};
export const projectCreateInputSchema = z
  .object({
    ...fields,
    description: fields.description.optional(),
    ownerId: fields.ownerId.optional(),
    departmentIds: fields.departmentIds.default([]),
    type: type.default("STANDARD"),
    eventDate: fields.eventDate.optional(),
  })
  .strict();
export const projectUpdateInputSchema = z
  .object(fields)
  .partial()
  .strict()
  .refine((value) => Object.values(value).some((field) => field !== undefined))
  .transform(
    (value) =>
      Object.fromEntries(
        Object.entries(value).filter(([, field]) => field !== undefined),
      ) as typeof value,
  );
export const projectArchiveInputSchema = z
  .object({ archived: z.boolean() })
  .strict();
export const projectPinInputSchema = z.object({ pinned: z.boolean() }).strict();
export const projectListInputSchema = z
  .object({
    departmentId: projectIdentifierSchema.optional(),
    type: type.optional(),
    mine: z.boolean().default(false),
  })
  .strict();
export const projectTaskFiltersSchema = z
  .object({
    ownerId: projectIdentifierSchema.optional(),
    due: z.enum(["OVERDUE", "WEEK", "LATER"]).optional(),
    blocked: z.boolean().default(false),
  })
  .strict();

export const projectPersonSchema = z
  .object({
    id: projectIdentifierSchema,
    nameEn: text,
    nameAr: text.nullable(),
    active: z.boolean(),
  })
  .strict();
export const projectDepartmentSchema = z
  .object({
    id: projectIdentifierSchema,
    slug: text,
    nameEn: text,
    nameAr: text,
  })
  .strict();
const count = z.number().int().nonnegative();
export const projectMetricsSchema = z
  .object({
    done: count,
    total: count,
    inProgress: count,
    inReview: count,
    open: count,
    progress: z.number().min(0).max(1),
    health: z
      .object({
        status: z.enum(["ON_TRACK", "AT_RISK", "OFF_TRACK"]),
        reason: z.enum([
          "ON_TRACK",
          "OVERDUE",
          "BLOCKED",
          "ESCALATED",
          "EVENT_OVERDUE",
          "EVENT_PROGRESS",
        ]),
        count,
      })
      .strict(),
  })
  .strict();
export const projectDtoSchema = z
  .object({
    id: projectIdentifierSchema,
    name: text,
    description: text.nullable(),
    owner: projectPersonSchema,
    departments: z.array(projectDepartmentSchema),
    type,
    eventDate: date.nullable(),
    status: z.enum(["ACTIVE", "ARCHIVED"]),
    pinned: z.boolean(),
    metrics: projectMetricsSchema,
    permissions: z
      .object({ edit: z.boolean(), archive: z.boolean(), delete: z.boolean() })
      .strict(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .strict();
export type ProjectDto = z.infer<typeof projectDtoSchema>;
export type ProjectPerson = z.infer<typeof projectPersonSchema>;
export type ProjectDepartment = z.infer<typeof projectDepartmentSchema>;
export type ProjectCreateInput = z.infer<typeof projectCreateInputSchema>;
export type ProjectUpdateInput = z.infer<typeof projectUpdateInputSchema>;
export type ProjectListInput = z.infer<typeof projectListInputSchema>;
export type ProjectTaskFilters = z.infer<typeof projectTaskFiltersSchema>;
export const projectDetailDtoSchema = projectDtoSchema
  .extend({
    people: z.array(projectPersonSchema),
    tasks: z.array(taskDtoSchema),
  })
  .strict();
export const projectListDtoSchema = z
  .object({
    projects: z.array(projectDtoSchema),
    departments: z.array(projectDepartmentSchema),
    owners: z.array(projectPersonSchema),
  })
  .strict();
export const projectDeletedDtoSchema = z
  .object({ id: projectIdentifierSchema })
  .strict();
export type ProjectListDto = z.infer<typeof projectListDtoSchema>;
export type ProjectDetailDto = z.infer<typeof projectDetailDtoSchema>;
