import { taskCreateInputSchema, type TaskCreateInput } from "../tasks";
import { deriveCaptureDraft, type CaptureDraft } from "./draft";
import type { CaptureContext } from "./types";

/** Read the ordered checklist text also stored by earlier offline drafts. */
export function captureChecklistSteps(text: string): string[] {
  return text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);
}

export interface CaptureSubmissionDetails {
  requesterId?: string;
  description?: string;
  checklist?: readonly string[];
  isPrivate?: boolean;
}

export type CaptureSubmissionResult =
  | { ok: true; input: TaskCreateInput }
  | {
      ok: false;
      reason:
        | "emptyTitle"
        | "unresolved"
        | "privateOwner"
        | "requesterUnavailable"
        | "invalidDetails";
    };

/** Prepare a detached ordinary-capture payload; persistence revalidates authorization. */
export function prepareCaptureSubmission(
  draft: CaptureDraft,
  ctx: CaptureContext,
  details: CaptureSubmissionDetails = {},
): CaptureSubmissionResult {
  if (!draft.input.trim()) return { ok: false, reason: "emptyTitle" };
  const derived = deriveCaptureDraft(draft, ctx);
  if (!derived.title.trim()) return { ok: false, reason: "emptyTitle" };
  if (
    derived.needsResolution ||
    !ctx.users.some(
      (user) => user.id === derived.ownerId && user.active !== false,
    ) ||
    (derived.projectId !== undefined &&
      !ctx.projects.some(
        (project) =>
          project.id === derived.projectId && project.status !== "ARCHIVED",
      ))
  )
    return { ok: false, reason: "unresolved" };

  const parsed = taskCreateInputSchema.safeParse({
    title: derived.title,
    ownerId: derived.ownerId,
    requesterId:
      details.requesterId === undefined
        ? ctx.currentUserId
        : details.requesterId,
    projectId: derived.projectId ?? null,
    dueDate: derived.dueDate ?? null,
    dueTime: derived.dueTime ?? null,
    priority: derived.priority,
    isPrivate: details.isPrivate === undefined ? false : details.isPrivate,
    description:
      details.description === undefined || details.description === ""
        ? null
        : details.description,
    assignDirectly: false,
    ...(details.checklist !== undefined
      ? { checklist: details.checklist }
      : {}),
  });
  if (!parsed.success) return { ok: false, reason: "invalidDetails" };
  if (parsed.data.isPrivate && parsed.data.ownerId !== ctx.currentUserId)
    return { ok: false, reason: "privateOwner" };
  if (
    !ctx.users.some(
      (user) => user.id === parsed.data.requesterId && user.active !== false,
    )
  )
    return { ok: false, reason: "requesterUnavailable" };
  return { ok: true, input: parsed.data };
}
