import {
  addWorkingDays,
  calendarDateToStorage,
  calendarWeekday,
  deadlineInstant,
  endOfWorkWeek,
} from "../time";
import { findDates } from "./dates";
import { linkSpans, maskLinks, normalizeText, sourceSpan } from "./normalize";
import { findTimes } from "./times";
import type {
  CaptureContext,
  CaptureSpan,
  CaptureToken,
  ParsedCapture,
} from "./types";
import { parseCapture } from "./index";

export type CaptureReferenceKind = "person" | "project";
export type CaptureDraftKind = CaptureToken["kind"];

export interface CaptureDraftAnchor extends Readonly<CaptureSpan> {
  readonly text: string;
}
export interface CaptureDraftChoice {
  readonly id: string;
  readonly anchors: readonly CaptureDraftAnchor[];
}
export interface CaptureLiteral extends CaptureDraftAnchor {
  readonly kind: CaptureDraftKind;
}
export interface CaptureDraft {
  readonly input: string;
  readonly choices: Readonly<
    Partial<Record<CaptureReferenceKind, CaptureDraftChoice>>
  >;
  readonly literals: readonly CaptureLiteral[];
  /** Context fallback only; it never invents text or a source token. */
  readonly projectId?: string;
  readonly dueDateOverride?: string;
}
export interface CaptureSelectionIssue {
  readonly kind: CaptureReferenceKind;
  readonly id: string;
  readonly reason: "unavailable" | "changed";
}
export interface DerivedCaptureDraft extends ParsedCapture {
  readonly selectionIssues: readonly CaptureSelectionIssue[];
}

export function createCaptureDraft(
  input = "",
  options: { projectId?: string } = {},
): CaptureDraft {
  return {
    input,
    choices: {},
    literals: [],
    ...(options.projectId !== undefined
      ? { projectId: options.projectId }
      : {}),
  };
}

export function hasCaptureDraft(draft: CaptureDraft): boolean {
  return Boolean(draft.input.trim() || draft.dueDateOverride);
}

/** Override the deadline without rewriting the text or its source tokens. */
export function setCaptureDraftDate(
  draft: CaptureDraft,
  date?: string,
): CaptureDraft {
  if (date === draft.dueDateOverride) return draft;
  if (date !== undefined) {
    calendarDateToStorage(date);
    return { ...draft, dueDateOverride: date };
  }
  const next = { ...draft };
  delete next.dueDateOverride;
  return next;
}

function exact(input: string, anchor: CaptureDraftAnchor): boolean {
  return (
    Number.isInteger(anchor.start) &&
    Number.isInteger(anchor.end) &&
    anchor.start >= 0 &&
    anchor.end > anchor.start &&
    anchor.end <= input.length &&
    input.slice(anchor.start, anchor.end) === anchor.text
  );
}

function splitSurrogate(text: string, index: number): boolean {
  return (
    index > 0 &&
    index < text.length &&
    /[\uD800-\uDBFF]/.test(text[index - 1]) &&
    /[\uDC00-\uDFFF]/.test(text[index])
  );
}

/** One conservative replacement interval; offsets always refer to UTF-16 text. */
export function editCaptureDraft(
  draft: CaptureDraft,
  input: string,
): CaptureDraft {
  if (input === draft.input) return draft;
  let prefix = 0;
  while (
    prefix < draft.input.length &&
    prefix < input.length &&
    draft.input[prefix] === input[prefix]
  )
    prefix++;
  if (splitSurrogate(draft.input, prefix) || splitSurrogate(input, prefix))
    prefix--;
  let suffix = 0;
  while (
    suffix < draft.input.length - prefix &&
    suffix < input.length - prefix &&
    draft.input[draft.input.length - suffix - 1] ===
      input[input.length - suffix - 1]
  )
    suffix++;
  if (
    splitSurrogate(draft.input, draft.input.length - suffix) ||
    splitSurrogate(input, input.length - suffix)
  )
    suffix--;
  const end = draft.input.length - suffix;
  const delta = input.length - draft.input.length;
  function remap<T extends CaptureDraftAnchor>(anchor: T): T | undefined {
    if (!exact(draft.input, anchor)) return undefined;
    const overlaps =
      prefix === end
        ? prefix > anchor.start && prefix < anchor.end
        : prefix < anchor.end && end > anchor.start;
    if (overlaps) return undefined;
    const mapped =
      anchor.start >= end
        ? { ...anchor, start: anchor.start + delta, end: anchor.end + delta }
        : anchor;
    return exact(input, mapped) ? mapped : undefined;
  }
  const choices: Partial<Record<CaptureReferenceKind, CaptureDraftChoice>> = {};
  for (const kind of ["person", "project"] as const) {
    const choice = draft.choices[kind];
    if (!choice) continue;
    const anchors = choice.anchors.map(remap);
    // One ID resolves a whole reference group; changing any member invalidates it.
    if (anchors.every((anchor) => anchor !== undefined))
      choices[kind] = { id: choice.id, anchors };
  }
  return {
    ...draft,
    input,
    choices,
    literals: draft.literals.flatMap((anchor) => {
      const mapped = remap(anchor);
      return mapped ? [mapped] : [];
    }),
  };
}

function available(
  ctx: CaptureContext,
  kind: CaptureReferenceKind,
  id: string,
): boolean {
  if (!id.trim()) return false;
  return kind === "person"
    ? ctx.users.some((user) => user.id === id && user.active !== false)
    : ctx.projects.some(
        (project) => project.id === id && project.status !== "ARCHIVED",
      );
}

function references(
  tokens: readonly CaptureToken[],
  kind: CaptureReferenceKind,
): CaptureDraftAnchor[] {
  return tokens
    .filter((token) => token.kind === kind)
    .map(({ start, end, text }) => ({ start, end, text }));
}

/** The chosen ID applies to the group, including unknown or identical-name refs. */
export function chooseCaptureReference(
  draft: CaptureDraft,
  kind: CaptureReferenceKind,
  id: string,
  ctx: CaptureContext,
): CaptureDraft {
  if (!available(ctx, kind, id))
    throw new RangeError(`Capture ${kind} choice is unavailable.`);
  const anchors = references(parseCapture(draft.input, ctx).tokens, kind);
  return {
    ...draft,
    choices: { ...draft.choices, [kind]: { id, anchors } },
    literals: draft.literals.filter((literal) => literal.kind !== kind),
  };
}

function mask(input: string, spans: readonly CaptureSpan[]): string {
  const characters = input.split("");
  for (const span of spans)
    for (let index = span.start; index < span.end; index++)
      characters[index] = "\uFFFF";
  return characters.join("");
}

/** Discover earlier candidates in one scan, so removing a chip cannot promote them. */
function groupAnchors(
  draft: CaptureDraft,
  kind: CaptureDraftKind,
  ctx: CaptureContext,
): CaptureDraftAnchor[] {
  const tokens = parseCapture(draft.input, ctx).tokens;
  if (kind !== "date" && kind !== "time")
    return tokens
      .filter((token) => token.kind === kind)
      .map(({ start, end, text }) => ({ start, end, text }));
  const metadata = tokens.filter(
    (token) =>
      token.kind === "person" ||
      token.kind === "project" ||
      token.kind === "priority",
  );
  const normalized = normalizeText(mask(draft.input, metadata));
  const text = maskLinks(normalized.text);
  const dates = findDates(text, ctx.today);
  const matches = kind === "date" ? dates : findTimes(mask(text, dates));
  return matches.map((match) => {
    const span = sourceSpan(normalized, match);
    return { ...span, text: draft.input.slice(span.start, span.end) };
  });
}

export function makeCaptureLiteral(
  draft: CaptureDraft,
  kind: CaptureDraftKind,
  ctx: CaptureContext,
): CaptureDraft {
  const anchors = groupAnchors(draft, kind, ctx);
  const choices = { ...draft.choices };
  if (kind === "person" || kind === "project") delete choices[kind];
  const next = {
    ...draft,
    choices,
    literals: [
      ...draft.literals.filter((literal) => literal.kind !== kind),
      ...anchors.map((anchor) => ({ ...anchor, kind })),
    ],
  };
  // Removing an unanchored project chip clears its context fallback as well.
  if (kind === "project") delete next.projectId;
  return next;
}

function compatibleReferences(
  choice: CaptureDraftChoice,
  kind: CaptureReferenceKind,
  tokens: readonly CaptureToken[],
): boolean {
  const group = tokens.filter((token) => token.kind === kind);
  const equivalent = (token: CaptureToken) =>
    (token.kind === "person" || token.kind === "project") &&
    token.candidateIds.length === 1 &&
    token.candidateIds[0] === choice.id;
  if (group.length > 0 && group.every(equivalent)) return true;
  const same = (left: CaptureDraftAnchor, right: CaptureDraftAnchor) =>
    left.start === right.start &&
    left.end === right.end &&
    left.text === right.text;
  return (
    choice.anchors.every((anchor) =>
      group.some((token) => same(anchor, token)),
    ) &&
    group.every(
      (token) =>
        choice.anchors.some((anchor) => same(anchor, token)) ||
        equivalent(token),
    )
  );
}

function title(
  input: string,
  tokens: readonly CaptureToken[],
  literals: readonly CaptureLiteral[],
): string {
  const removed = new Uint8Array(input.length);
  for (const token of tokens)
    if (token.removed) removed.fill(1, token.start, token.end);
  let remaining = "";
  const origins: number[] = [];
  let space = false;
  for (let index = 0; index < input.length; index++) {
    const character = removed[index] ? " " : input[index];
    if (/\s/u.test(character)) {
      if (remaining) space = true;
      continue;
    }
    if (space) {
      remaining += " ";
      origins.push(-1);
      space = false;
    }
    remaining += character;
    origins.push(index);
  }
  const trimmed = remaining.replace(/[\s\p{P}]+$/gu, "").trim();
  const literalEnd = origins.reduce(
    (end, origin, index) =>
      literals.some(
        (literal) => origin >= literal.start && origin < literal.end,
      )
        ? index + 1
        : end,
    0,
  );
  const linkEnd = linkSpans(remaining).at(-1)?.end ?? 0;
  return (
    remaining.slice(0, Math.max(trimmed.length, literalEnd, linkEnd)).trim() ||
    input
  );
}

export function deriveCaptureDraft(
  draft: CaptureDraft,
  ctx: CaptureContext,
): DerivedCaptureDraft {
  const literals = draft.literals.filter((literal) =>
    exact(draft.input, literal),
  );
  if (
    literals.length === 0 &&
    !draft.choices.person &&
    !draft.choices.project &&
    draft.projectId === undefined &&
    draft.dueDateOverride === undefined
  ) {
    return { ...parseCapture(draft.input, ctx), selectionIssues: [] };
  }
  const parsed = parseCapture(mask(draft.input, literals), ctx);
  const rawTokens = literals.length
    ? parseCapture(draft.input, ctx).tokens
    : parsed.tokens;
  // Removing another field does not undo an explicit time merely because its
  // words are no longer adjacent to a parsed date or extracted reference.
  const retainedTime = rawTokens.find(
    (token) =>
      token.kind === "time" &&
      !literals.some(
        (literal) => literal.start < token.end && token.start < literal.end,
      ),
  );
  const effectiveTokens = retainedTime
    ? [
        ...parsed.tokens.filter((token) => token.kind !== "time"),
        retainedTime,
      ].sort((left, right) => left.start - right.start)
    : parsed.tokens;
  const selectionIssues: CaptureSelectionIssue[] = [];
  const selected: Partial<Record<CaptureReferenceKind, string>> = {};
  for (const kind of ["person", "project"] as const) {
    const choice = draft.choices[kind];
    if (!choice) continue;
    const reason = !available(ctx, kind, choice.id)
      ? "unavailable"
      : !choice.anchors.every((anchor) => exact(draft.input, anchor)) ||
          !compatibleReferences(choice, kind, rawTokens)
        ? "changed"
        : undefined;
    if (reason) selectionIssues.push({ kind, id: choice.id, reason });
    else selected[kind] = choice.id;
  }
  const tokens: CaptureToken[] = effectiveTokens.map((token) => {
    const source = {
      ...token,
      text: draft.input.slice(token.start, token.end),
    };
    if (source.kind !== "person" && source.kind !== "project") return source;
    const id = selected[source.kind];
    return id
      ? {
          ...source,
          status: "resolved",
          removed: true,
          value: id,
          candidateIds: [id],
        }
      : source;
  });
  const ownerId = selected.person ?? parsed.ownerId;
  let projectId = selected.project ?? parsed.projectId;
  if (
    !projectId &&
    !references(rawTokens, "project").length &&
    draft.projectId !== undefined
  ) {
    if (available(ctx, "project", draft.projectId)) projectId = draft.projectId;
    else
      selectionIssues.push({
        kind: "project",
        id: draft.projectId,
        reason: "unavailable",
      });
  }
  const date = tokens.find((token) => token.kind === "date");
  const time = tokens.find((token) => token.kind === "time");
  const dueDate =
    draft.dueDateOverride ??
    date?.value ??
    (time
      ? deadlineInstant(ctx.today, time.value).getTime() > ctx.now.getTime()
        ? ctx.today
        : addWorkingDays(ctx.today, 1, ctx.holidays)
      : ownerId === ctx.currentUserId
        ? endOfWorkWeek(ctx.today)
        : undefined);
  const warnings: ParsedCapture["warnings"] = [];
  if (dueDate) {
    if (calendarWeekday(dueDate) >= 5)
      warnings.push({ code: "weekend", date: dueDate });
    if (ctx.holidays.has(dueDate))
      warnings.push({ code: "holiday", date: dueDate });
  }
  return {
    title: title(draft.input, tokens, literals),
    ownerId,
    ...(projectId ? { projectId } : {}),
    ...(dueDate ? { dueDate } : {}),
    ...(time ? { dueTime: time.value } : {}),
    priority: parsed.priority,
    tokens,
    warnings,
    selectionIssues,
    needsResolution:
      selectionIssues.length > 0 ||
      tokens.some(
        (token) =>
          (token.kind === "person" || token.kind === "project") &&
          token.status !== "resolved",
      ),
  };
}
