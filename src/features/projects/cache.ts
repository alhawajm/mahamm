import type { QueryClient, QueryKey } from "@tanstack/react-query";
import {
  projectListInputSchema,
  type ProjectDetailDto,
  type ProjectDto,
  type ProjectListDto,
} from "../../lib/projects";

type CachedProjectData = ProjectListDto | ProjectDetailDto;
export type ProjectCacheSnapshot = [QueryKey, CachedProjectData | undefined][];
export const projectCacheKey = (actorId: string) =>
  ["projects", actorId] as const;

export function snapshotProjects(
  client: QueryClient,
  actorId: string,
): ProjectCacheSnapshot {
  return client.getQueriesData<CachedProjectData>({
    queryKey: projectCacheKey(actorId),
  });
}
export function restoreProjects(
  client: QueryClient,
  snapshot: ProjectCacheSnapshot,
) {
  for (const [key, data] of snapshot) {
    if (data !== undefined) client.setQueryData(key, data);
  }
}
export function orderProjects(projects: readonly ProjectDto[]): ProjectDto[] {
  return [...projects].sort(
    (a, b) =>
      Number(a.status === "ARCHIVED") - Number(b.status === "ARCHIVED") ||
      Number(b.pinned) - Number(a.pinned) ||
      a.name.localeCompare(b.name, "en") ||
      a.id.localeCompare(b.id, "en"),
  );
}

/** Touch only this actor's cache; retain task/People detail and unrelated records. */
export function updateProjectCache(
  client: QueryClient,
  actorId: string,
  id: string,
  change: (project: ProjectDto) => ProjectDto | null,
  fallback?: ProjectDto,
) {
  const snapshot = snapshotProjects(client, actorId);
  const known = snapshot.reduce<ProjectDto | undefined>((found, [, cached]) => {
    if (found || !cached) return found;
    return "projects" in cached
      ? cached.projects.find((project) => project.id === id)
      : cached.id === id
        ? cached
        : undefined;
  }, fallback);
  for (const [key, cached] of snapshot) {
    if (!cached) continue;
    if ("projects" in cached) {
      const parsed = projectListInputSchema.safeParse(key[3]);
      if (!parsed.success) continue;
      const filter = parsed.data;
      const next = cached.projects.filter((project) => project.id !== id);
      const previous =
        cached.projects.find((project) => project.id === id) ?? known;
      const changed = previous ? change(previous) : null;
      if (
        changed &&
        (!filter.mine || changed.owner.id === actorId) &&
        (!filter.type || changed.type === filter.type) &&
        (!filter.departmentId ||
          changed.departments.some(
            (department) => department.id === filter.departmentId,
          ))
      )
        next.push(changed);
      client.setQueryData(key, { ...cached, projects: orderProjects(next) });
    } else if (cached.id === id) {
      const changed = change(cached);
      // Keep an open detail mounted until deletion has been acknowledged/navigation.
      if (changed) client.setQueryData(key, { ...cached, ...changed });
    }
  }
}

/** Serialize complete optimistic lifecycles, including across mounted screens. */
const queues = new WeakMap<QueryClient, Promise<void>>();
export async function lockProjectCache(
  client: QueryClient,
): Promise<() => void> {
  const previous = queues.get(client) ?? Promise.resolve();
  let release: () => void = () => undefined;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  queues.set(
    client,
    previous.then(() => next),
  );
  await previous;
  return release;
}
