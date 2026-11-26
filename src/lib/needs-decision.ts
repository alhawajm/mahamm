import { z } from "zod";
import type { Task } from "../generated/prisma/client";
import { deadlineInstant, workingDaysBetween } from "./time";

export const decisionThresholdSchema = z.number().int().nonnegative();
export const decisionRulesSchema = z.strictObject({
  rolloverCount: decisionThresholdSchema,
  overdueWorkingDays: decisionThresholdSchema,
});

type DecisionRules = z.infer<typeof decisionRulesSchema>;

export const defaultDecisionRules: Readonly<DecisionRules> = {
  rolloverCount: 3,
  overdueWorkingDays: 5,
};

/** Derive the flag for an accepted task already visible to the viewer. */
export function acceptedTaskNeedsDecision(
  task: Pick<Task, "status" | "rolloverCount" | "dueTime"> & {
    dueDate: string | null;
  },
  {
    now,
    today,
    holidays,
    decisionRules = defaultDecisionRules,
  }: {
    now: string;
    today: string;
    holidays: readonly string[];
    decisionRules?: Readonly<DecisionRules>;
  },
): boolean {
  if (task.status === "DONE" || task.status === "DROPPED") return false;
  if (task.rolloverCount >= decisionRules.rolloverCount) return true;
  const { dueDate, dueTime } = task;
  return (
    dueDate !== null &&
    deadlineInstant(dueDate, dueTime) < new Date(now) &&
    workingDaysBetween(dueDate, today, new Set(holidays)) >=
      decisionRules.overdueWorkingDays
  );
}
