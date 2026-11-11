import { maskLinks, normalizeForMatch } from "./normalize";
import type { CaptureContext, CaptureToken } from "./types";

type ReferenceToken = Extract<CaptureToken, { kind: "person" | "project" }>;
type Alias = { id: string; name: string };

function referenceName(value: string): string {
  return normalizeForMatch(value)
    .replaceAll("_", " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function aliases(ctx: CaptureContext, kind: "person" | "project"): Alias[] {
  if (kind === "project")
    return ctx.projects
      .filter((project) => project.status !== "ARCHIVED")
      .map((project) => ({
        id: project.id,
        name: referenceName(project.name),
      }));
  return ctx.users
    .filter((user) => user.active !== false)
    .flatMap((user) =>
      [user.nameEn, user.nameAr]
        .filter((name) => !!name)
        .map((name) => ({
          id: user.id,
          name: referenceName(name!),
        })),
    );
}

/** Longest known multiword prefix; unrelated following title words stay intact. */
export function findReferences(
  text: string,
  ctx: CaptureContext,
): ReferenceToken[] {
  text = maskLinks(text);
  const lists = {
    person: aliases(ctx, "person"),
    project: aliases(ctx, "project"),
  };
  const result: ReferenceToken[] = [];
  const markers = /(?<![\p{L}\p{M}\p{N}_@#])([@#])([\p{L}\p{M}\p{N}_'’-]+)/gu;
  for (const match of text.matchAll(markers)) {
    if (result.some((token) => token.end > match.index)) continue;
    const kind = match[1] === "@" ? "person" : "project";
    const options = lists[kind];
    let end = match.index + match[0].length;
    let query = referenceName(match[2]);
    while (true) {
      const next = /^[ \t]+([\p{L}\p{M}\p{N}'’-]+)/u.exec(text.slice(end));
      if (!next) break;
      const extended = `${query} ${next[1]}`;
      if (!options.some((option) => option.name.startsWith(extended))) break;
      query = extended;
      end += next[0].length;
    }
    const candidateIds = [
      ...new Set(
        options
          .filter((option) => option.name.startsWith(query))
          .map((option) => option.id),
      ),
    ];
    result.push({
      kind,
      start: match.index,
      end,
      text: text.slice(match.index, end),
      removed: candidateIds.length === 1,
      status:
        candidateIds.length === 0
          ? "unknown"
          : candidateIds.length === 1
            ? "resolved"
            : "ambiguous",
      candidateIds,
      ...(candidateIds.length === 1 ? { value: candidateIds[0] } : {}),
    });
  }
  for (const kind of ["person", "project"] as const) {
    const tokens = result.filter((token) => token.kind === kind);
    const ids = new Set(tokens.flatMap((token) => token.candidateIds));
    if (
      tokens.length > 1 &&
      (ids.size !== 1 || tokens.some((token) => token.status !== "resolved"))
    )
      for (const token of tokens) {
        if (token.status !== "unknown") token.status = "ambiguous";
        token.removed = false;
        delete token.value;
      }
  }
  return result;
}
