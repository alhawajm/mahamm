import type { QueryClient } from "@tanstack/react-query";
import type { TeamDirectoryDto, TeamPersonDto } from "../../lib/team";

export const teamKey = (actorId: string) => ["team", actorId] as const;

/** Hide a revoked task immediately while the active Team projections reread. */
export function evictTeamTask(
  client: QueryClient,
  actorId: string,
  task: { id: string; ownerId: string },
) {
  const matches = ({ id }: { id: string }) => id === task.id;
  client.setQueriesData<TeamDirectoryDto | TeamPersonDto | null>(
    { queryKey: teamKey(actorId) },
    (current) => {
      if (!current || current.actorId !== actorId) return current;
      if ("people" in current) {
        return {
          ...current,
          people: current.people.map((person) =>
            person.id === task.ownerId || person.inProgress.some(matches)
              ? {
                  ...person,
                  counts: null,
                  inProgress: person.inProgress.filter(
                    (entry) => !matches(entry),
                  ),
                }
              : person,
          ),
        };
      }
      if (
        current.person.id !== task.ownerId &&
        !current.inProgress.some(matches) &&
        !current.todayTasks.some(matches) &&
        !current.weekTasks.some(matches)
      )
        return current;
      return {
        ...current,
        counts: null,
        inProgress: current.inProgress.filter((entry) => !matches(entry)),
        todayTasks: current.todayTasks.filter((entry) => !matches(entry)),
        weekTasks: current.weekTasks.filter((entry) => !matches(entry)),
      };
    },
  );
}
