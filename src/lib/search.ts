import { z } from "zod";
import { taskDtoSchema } from "./tasks";

export const searchActorHeader = "x-mahamm-search-actor";
export const maxSearchQueryLength = 100;
export const maxSearchRecentItems = 6;
export const maxSearchIdLength = 128;

const searchId = z
  .string()
  .max(maxSearchIdLength)
  .regex(/^[A-Za-z0-9_-]+$/u);
export const searchRecentSchema = z.strictObject({
  kind: z.enum(["task", "project", "person"]),
  id: searchId,
});
export const searchRecentMarkerSchema = z
  .string()
  .max(maxSearchIdLength + "project:".length)
  .transform((value) => {
    const separator = value.indexOf(":");
    return separator > 0
      ? { kind: value.slice(0, separator), id: value.slice(separator + 1) }
      : null;
  })
  .pipe(searchRecentSchema);

export const searchQuerySchema = z
  .string()
  .max(maxSearchQueryLength)
  .refine((value) => !value.includes("\u0000"))
  .trim();

export const searchResultSchema = z.strictObject({
  tasks: z.array(
    z.strictObject({
      id: searchId,
      title: z.string(),
      status: taskDtoSchema.shape.status,
      blocked: z.boolean(),
      project: z.strictObject({ id: searchId, name: z.string() }).nullable(),
    }),
  ),
  projects: z.array(
    z.strictObject({
      id: searchId,
      name: z.string(),
      status: z.enum(["ACTIVE", "ARCHIVED"]),
    }),
  ),
  people: z.array(
    z.strictObject({
      id: searchId,
      nameEn: z.string(),
      nameAr: z.string().nullable(),
    }),
  ),
});

export type SearchRecent = z.infer<typeof searchRecentSchema>;
export type SearchResult = z.infer<typeof searchResultSchema>;
export type SearchInput = { query: string } | { recent: SearchRecent[] };
