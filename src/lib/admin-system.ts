import { z } from "zod";
import { taskIdentifierSchema } from "./tasks";

export const scheduledSystemJobs = [
  "overdue",
  "inbox",
  "review",
  "stale",
  "digest",
  "rollover",
  "weeklySummary",
  "recurrence",
  "dueSoon",
  "failureSummary",
  "schedule",
  "pushConfiguration",
  "attachmentCleanup",
] as const;

export const adminSystemJobSchema = z.enum([
  "heartbeat",
  ...scheduledSystemJobs,
]);

export const adminSystemSchema = z.strictObject({
  version: z.string().min(1),
  revision: z
    .string()
    .regex(/^[a-f0-9]{7,40}$/u)
    .nullable(),
  startedAt: z.iso.datetime(),
  database: z.enum(["ok", "unavailable"]),
  runs: z
    .array(
      z.strictObject({
        id: taskIdentifierSchema,
        job: adminSystemJobSchema,
        startedAt: z.iso.datetime(),
        finishedAt: z.iso.datetime().nullable(),
        status: z.enum(["succeeded", "failed", "running"]),
      }),
    )
    .max(50),
});

export type AdminSystem = z.infer<typeof adminSystemSchema>;
