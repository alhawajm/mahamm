import { z } from "zod";
import { inboxOutcomeSchema, inboxPersonSchema } from "./inbox";
import { taskDtoSchema, taskIdentifierSchema } from "./tasks";

export { myRequestsPath } from "./workspace-links";
export const myRequestsActorHeader = "x-mahamm-my-requests-actor";
const id = taskIdentifierSchema;

const row = z.strictObject({
  id,
  title: taskDtoSchema.shape.title,
  owner: inboxPersonSchema,
  dueDate: taskDtoSchema.shape.dueDate,
  dueTime: taskDtoSchema.shape.dueTime,
  project: z.strictObject({ id, name: z.string() }).nullable(),
  state: z.discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("task"),
      status: taskDtoSchema.shape.status,
      isBlocked: z.boolean(),
    }),
    z.strictObject({
      kind: z.literal("request"),
      outcome: inboxOutcomeSchema.exclude(["ACCEPTED"]),
    }),
  ]),
});

export const myRequestsSchema = z.strictObject({
  actorId: id,
  items: z.array(row),
});
export type MyRequests = z.infer<typeof myRequestsSchema>;
export type MyRequest = z.infer<typeof row>;

export function myRequestHref(request: MyRequest) {
  const id = encodeURIComponent(request.id);
  return request.state.kind === "task"
    ? `/tasks/${id}`
    : `/inbox?tab=sent&task=${id}`;
}
