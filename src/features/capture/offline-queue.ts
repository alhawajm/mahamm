import "../../../public/capture-queue.js";

import type { CaptureDraft } from "../../lib/capture/draft";
import {
  taskCreateInputSchema,
  taskDtoSchema,
  type TaskCreateInput,
  type TaskDto,
} from "../../lib/tasks";
import type { CaptureDetails } from "./types";

export type OfflineCaptureReviewReason = "INVALID_INPUT" | "CONFLICT";

export interface OfflineCapture {
  id: string;
  actorId: string;
  capturedAt: string;
  input: TaskCreateInput;
  state: "queued" | "review";
  reason?: OfflineCaptureReviewReason;
  source?: { draft: CaptureDraft; details: CaptureDetails };
}

export interface OfflineCaptureReplayResult {
  sent: { id: string; task?: TaskDto; unavailable?: true }[];
  review: { id: string; reason: OfflineCaptureReviewReason }[];
  remaining: number;
  paused?: "auth" | "offline" | "transient";
}

export interface OfflineCaptureSave {
  actorId: string;
  input: TaskCreateInput;
  capturedAt: string;
  id?: string;
  source?: { draft: CaptureDraft; details: CaptureDetails };
  replaceReviewId?: string;
}

interface QueueRuntime {
  save(value: OfflineCaptureSave): Promise<OfflineCapture>;
  list(actorId: string): Promise<OfflineCapture[]>;
  remove(actorId: string, id: string): Promise<boolean>;
  replay(actorId: string): Promise<OfflineCaptureReplayResult>;
  subscribe(listener: (actorId: string) => void): () => void;
  syncTag: string;
  messageType: string;
}

function runtime(): QueueRuntime {
  return (
    globalThis as typeof globalThis & { MahammCaptureQueue: QueueRuntime }
  ).MahammCaptureQueue;
}

/** Registers offline replay without asking for notification permission. */
export async function initializeOfflineCaptureQueue(): Promise<void> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator))
    return;
  await navigator.serviceWorker.register("/sw.js", {
    scope: "/",
    updateViaCache: "none",
  });
}

async function requestBackgroundReplay(): Promise<void> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator))
    return;
  const registration = await navigator.serviceWorker.getRegistration("/");
  const sync = (
    registration as
      | (ServiceWorkerRegistration & {
          sync?: { register(tag: string): Promise<void> };
        })
      | undefined
  )?.sync;
  // Foreground reconnect/focus replay remains available where Sync is absent.
  await sync?.register(runtime().syncTag);
}

export async function saveOfflineCapture(
  value: OfflineCaptureSave,
): Promise<OfflineCapture> {
  const saved = await runtime().save({
    ...value,
    input: taskCreateInputSchema.parse(value.input),
  });
  void requestBackgroundReplay().catch(() => undefined);
  return saved;
}

export function listOfflineCaptures(
  actorId: string,
): Promise<OfflineCapture[]> {
  return runtime().list(actorId);
}

/** False means already absent or currently sending; the UI must retain it. */
export function removeOfflineCapture(
  actorId: string,
  id: string,
): Promise<boolean> {
  return runtime().remove(actorId, id);
}

export async function replayOfflineCaptures(
  actorId: string,
): Promise<OfflineCaptureReplayResult> {
  const result = await runtime().replay(actorId);
  return {
    ...result,
    sent: result.sent.map((receipt) => {
      const task = taskDtoSchema.safeParse(receipt.task);
      // A successful server acknowledgment must stay acknowledged even when an
      // older tab cannot read a newer DTO. The caller can refresh its queries.
      return {
        id: receipt.id,
        ...(task.success ? { task: task.data } : {}),
        ...(receipt.unavailable ? { unavailable: true as const } : {}),
      };
    }),
  };
}

/** Local, other-tab and background updates carry identity only, never task text. */
export function subscribeOfflineCaptures(
  listener: (actorId: string) => void,
): () => void {
  const unsubscribe = runtime().subscribe(listener);
  const message = (event: MessageEvent<unknown>) => {
    if (!event.data || typeof event.data !== "object") return;
    const data = event.data as { type?: unknown; actorId?: unknown };
    if (data.type === runtime().messageType && typeof data.actorId === "string")
      listener(data.actorId);
  };
  let channel: BroadcastChannel | undefined;
  try {
    if (typeof window !== "undefined" && typeof BroadcastChannel === "function")
      channel = new BroadcastChannel(runtime().messageType);
  } catch {
    // Restricted browser storage must not break the ordinary capture composer.
  }
  if (channel)
    channel.onmessage = (event: MessageEvent<{ actorId?: unknown }>) => {
      if (typeof event.data?.actorId === "string") listener(event.data.actorId);
    };
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator)
    navigator.serviceWorker.addEventListener("message", message);
  return () => {
    unsubscribe();
    channel?.close();
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator)
      navigator.serviceWorker.removeEventListener("message", message);
  };
}
