import type { Clock } from "../../lib/clock";
import type { PersonalStatsData } from "../../lib/personal-stats";
import type { Actor } from "../auth/permissions";
import { readPersonalMetricsSnapshot } from "./metrics";
import {
  taskInstant,
  taskTransaction,
  type TaskDatabase,
} from "./task-transaction";

export function readPersonalStats(
  database: TaskDatabase,
  actor: Pick<Actor, "id"> | null | undefined,
  subjectId: string,
  clock: Clock,
): Promise<PersonalStatsData> {
  const now = taskInstant(clock);
  return taskTransaction(database, async (transaction) => {
    const { current, subject, metrics } = await readPersonalMetricsSnapshot(
      transaction,
      actor,
      subjectId,
      now,
    );
    return {
      actorId: current.id,
      subject,
      updatedAt: now.toISOString(),
      metrics: {
        today: metrics.today,
        doneThisWeek: metrics.doneThisWeek,
        doneThisMonth: metrics.doneThisMonth,
        onTime: metrics.onTime,
        averageWorkingDays: metrics.averageWorkingDays,
        rolloversThisMonth: metrics.rolloversThisMonth,
        tasksRolledOverMoreThanOnce: metrics.tasksRolledOverMoreThanOnce,
        completedByWeek: metrics.completedByWeek,
      },
    };
  });
}
