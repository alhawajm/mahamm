import { z } from "zod";
import { captureUndoWindowSecondsSchema } from "./capture-context";
import {
  decisionThresholdSchema,
  defaultDecisionRules,
} from "./needs-decision";
import { defaultQuietHours, isTimeOfDay } from "./quiet-hours";

const time = z.string().refine(isTimeOfDay);

export const adminThresholdValuesSchema = z.strictObject({
  inboxReceiver: decisionThresholdSchema,
  inboxRequester: decisionThresholdSchema,
  review: decisionThresholdSchema,
  overdueRequester: decisionThresholdSchema,
  overdueEscalation: decisionThresholdSchema,
  staleOwner: decisionThresholdSchema,
  staleRequester: decisionThresholdSchema,
  wipLimit: decisionThresholdSchema,
  rollover: decisionThresholdSchema,
  quietStart: time,
  quietEnd: time,
  planHideAt: time,
  undoSeconds: captureUndoWindowSecondsSchema,
  deleteMinutes: z
    .number()
    .nonnegative()
    .refine((value) => Number.isSafeInteger(value * 60_000)),
});
type AdminThresholdValues = z.infer<typeof adminThresholdValuesSchema>;
export type AdminThresholdField = keyof AdminThresholdValues;

export const adminThresholdSettingKeys = {
  inboxReceiver: "inbox.remindReceiverAfterWD",
  inboxRequester: "inbox.notifyRequesterAfterWD",
  review: "review.remindReviewerAfterWD",
  overdueRequester: "overdue.notifyRequesterAfterWD",
  overdueEscalation: "overdue.escalateAfterWD",
  staleOwner: "stale.nudgeOwnerAfterWD",
  staleRequester: "stale.notifyRequesterAfterWD",
  wipLimit: "wip.softLimit",
  rollover: "rollover.decisionThreshold",
  quietStart: "quiet.start",
  quietEnd: "quiet.end",
  planHideAt: "plan.cardHideAt",
  undoSeconds: "undo.windowSeconds",
  deleteMinutes: "delete.creatorWindowMinutes",
} as const satisfies Record<AdminThresholdField, string>;

export const adminThresholdDefaults: Readonly<AdminThresholdValues> = {
  inboxReceiver: 1,
  inboxRequester: 2,
  review: 1,
  overdueRequester: 2,
  overdueEscalation: defaultDecisionRules.overdueWorkingDays,
  staleOwner: 3,
  staleRequester: 5,
  wipLimit: 3,
  rollover: defaultDecisionRules.rolloverCount,
  quietStart: defaultQuietHours.start,
  quietEnd: defaultQuietHours.end,
  planHideAt: "12:00",
  undoSeconds: 5,
  deleteMinutes: 10,
};

export const adminThresholdsUpdateSchema = z.strictObject({
  revision: z.string().regex(/^[a-f0-9]{64}$/u),
  values: adminThresholdValuesSchema,
});
export const adminThresholdsSchema = adminThresholdsUpdateSchema.extend({
  needsRepair: z.boolean(),
});
export type AdminThresholds = z.infer<typeof adminThresholdsSchema>;
export type AdminThresholdsUpdate = z.infer<typeof adminThresholdsUpdateSchema>;

export function undoFitsDeletionWindow(
  values: Pick<AdminThresholdValues, "undoSeconds" | "deleteMinutes">,
) {
  return values.undoSeconds * 1000 <= Math.round(values.deleteMinutes * 60_000);
}
