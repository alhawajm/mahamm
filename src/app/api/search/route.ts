import {
  maxSearchRecentItems,
  searchActorHeader,
  searchQuerySchema,
  searchRecentMarkerSchema,
  searchResultSchema,
  type SearchInput,
  type SearchRecent,
} from "../../../lib/search";
import { getActor } from "../../../server/auth/auth";
import { taskJson, taskRoute } from "../../../server/http/task-route";
import { getSearchResults } from "../../../server/services/search";
import { TaskError } from "../../../server/services/task-transaction";

export const runtime = "nodejs";

function searchInput(request: Request): SearchInput {
  const search = new URL(request.url).searchParams;
  const queries = search.getAll("q");
  const recent = search.getAll("recent");
  if (
    queries.length > 1 ||
    (queries.length > 0 && recent.length > 0) ||
    recent.length > maxSearchRecentItems ||
    [...search.keys()].some((key) => key !== "q" && key !== "recent")
  ) {
    throw new TaskError("INVALID_INPUT");
  }
  if (recent.length) {
    const markers: SearchRecent[] = [];
    for (const marker of recent) {
      const parsed = searchRecentMarkerSchema.safeParse(marker);
      if (!parsed.success) throw new TaskError("INVALID_INPUT");
      markers.push(parsed.data);
    }
    return { recent: markers };
  }
  const query = searchQuerySchema.safeParse(queries[0] ?? "");
  if (!query.success) throw new TaskError("INVALID_INPUT");
  return { query: query.data };
}

export async function GET(request: Request) {
  return taskRoute(async () => {
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    if (request.headers.get(searchActorHeader) !== actor.id)
      throw new TaskError("FORBIDDEN");
    const input = searchInput(request);
    const { db } = await import("../../../server/db");
    return taskJson(
      searchResultSchema.parse(await getSearchResults(db, actor, input)),
    );
  });
}
