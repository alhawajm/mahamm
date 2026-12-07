import {
  maxSearchRecentItems,
  searchRecentMarkerSchema,
} from "../../lib/search";

export const paths = {
  task: "/tasks/",
  project: "/projects/",
  person: "/team/",
} as const;
type RecentKind = keyof typeof paths;
export type Recent = `${RecentKind}:${string}`;

export function readRecents(actorId: string): Recent[] {
  try {
    const value: unknown = JSON.parse(
      sessionStorage.getItem(`mahamm:recent:${actorId}`) ?? "[]",
    );
    return Array.isArray(value)
      ? value
          .filter(
            (item): item is Recent =>
              searchRecentMarkerSchema.safeParse(item).success,
          )
          .slice(0, maxSearchRecentItems)
      : [];
  } catch {
    return [];
  }
}

export function remember(actorId: string, pathname: string) {
  for (const [kind, path] of Object.entries(paths)) {
    if (!pathname.startsWith(path)) continue;
    try {
      const id = decodeURIComponent(pathname.slice(path.length));
      if (id.includes("/")) return;
      const visit = `${kind}:${id}` as Recent;
      if (!searchRecentMarkerSchema.safeParse(visit).success) return;
      const recents = [
        visit,
        ...readRecents(actorId).filter((item) => item !== visit),
      ];
      sessionStorage.setItem(
        `mahamm:recent:${actorId}`,
        JSON.stringify(recents.slice(0, maxSearchRecentItems)),
      );
    } catch {
      // Search remains available in browsers that block session storage.
    }
    return;
  }
}
