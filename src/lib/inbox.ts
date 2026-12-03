import { z } from "zod";
import type { Acceptance, TaskStatus } from "../generated/prisma/client";
import { taskDateSchema, taskIdentifierSchema } from "./tasks";

const id = taskIdentifierSchema;
const message = z
  .string()
  .trim()
  .min(1)
  .refine((value) => !value.includes("\u0000"));
export const declineReasonSchema = z.enum([
  "NOT_MINE",
  "NO_CAPACITY",
  "NEED_INFO",
  "OTHER",
]);

export const inboxActionSchema = z
  .discriminatedUnion("action", [
    z.object({ action: z.literal("ACCEPT"), dueDate: taskDateSchema }).strict(),
    z
      .object({
        action: z.literal("DECLINE"),
        reason: declineReasonSchema,
        note: message.optional(),
      })
      .strict(),
    z.object({ action: z.literal("MERGE"), targetId: id }).strict(),
    z.object({ action: z.literal("ASK"), body: message }).strict(),
    z.object({ action: z.literal("REPLY"), body: message }).strict(),
    z.object({ action: z.literal("REASSIGN"), ownerId: id }).strict(),
    z.object({ action: z.literal("TAKE"), dueDate: taskDateSchema }).strict(),
    z.object({ action: z.literal("DROP"), reason: message }).strict(),
  ])
  .refine(
    (input) =>
      input.action !== "DECLINE" ||
      input.reason !== "OTHER" ||
      input.note !== undefined,
  );
export type InboxAction = z.infer<typeof inboxActionSchema>;

export const inboxPersonSchema = z
  .object({ id, nameEn: z.string(), nameAr: z.string().nullable() })
  .strict();
export const inboxOutcomeSchema = z.enum([
  "PENDING",
  "ACCEPTED",
  "DECLINED",
  "MERGED",
  "CANCELLED",
]);
export const inboxCardSchema = z
  .object({
    id,
    title: z.string(),
    owner: inboxPersonSchema,
    requester: inboxPersonSchema,
    fromChairman: z.boolean(),
    createdAt: z.iso.datetime(),
    dueDate: taskDateSchema.nullable(),
    dueTime: z.string().nullable(),
    project: z.object({ id, name: z.string() }).strict().nullable(),
    outcome: inboxOutcomeSchema,
    declineReason: declineReasonSchema.nullable(),
    declineNote: z.string().nullable(),
    dropReason: z.string().nullable(),
    mergedInto: z.string().nullable(),
    canCancel: z.boolean(),
    canRecover: z.boolean(),
    canReply: z.boolean(),
    comments: z.array(
      z
        .object({
          id,
          author: inboxPersonSchema,
          body: z.string(),
          createdAt: z.iso.datetime(),
        })
        .strict(),
    ),
  })
  .strict();
export const inboxDtoSchema = z
  .object({
    now: z.iso.datetime(),
    today: taskDateSchema,
    defaultDueDate: taskDateSchema,
    holidays: z.array(taskDateSchema),
    workloadCount: z.number().int().nonnegative(),
    received: z.array(inboxCardSchema),
    sent: z.array(inboxCardSchema),
    people: z.array(inboxPersonSchema),
    mergeTargets: z.array(z.object({ id, title: z.string() }).strict()),
  })
  .strict();

export type InboxDto = z.infer<typeof inboxDtoSchema>;
export type InboxCard = z.infer<typeof inboxCardSchema>;

export function inboxOutcome<T extends Acceptance>(
  acceptance: T,
  status: TaskStatus,
  merged: boolean,
): T | "MERGED" | "CANCELLED" {
  if (status !== "DROPPED" || acceptance === "ACCEPTED") return acceptance;
  return merged ? "MERGED" : "CANCELLED";
}

export function readInboxLocation(search: Pick<URLSearchParams, "getAll">): {
  tab: "received" | "sent";
  taskId?: string;
} {
  const tabs = search.getAll("tab");
  const [tab] = tabs;
  if (tabs.length !== 1 || (tab !== "received" && tab !== "sent"))
    return { tab: "received" };

  const tasks = search.getAll("task");
  const task = taskIdentifierSchema.safeParse(
    tasks.length === 1 ? tasks[0] : undefined,
  );
  return task.success ? { tab, taskId: task.data } : { tab };
}
