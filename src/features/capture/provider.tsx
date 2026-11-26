"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { z } from "zod";
import { useToast, type ToastHandle } from "../../components/ui/overlays";
import {
  captureContextDtoSchema,
  type CaptureContextDto,
} from "../../lib/capture-context";
import { captureContextKey } from "../../lib/capture-context-key";
import {
  chooseCaptureReference,
  createCaptureDraft,
  deriveCaptureDraft,
  editCaptureDraft,
  makeCaptureLiteral,
} from "../../lib/capture/draft";
import { prepareCaptureSubmission } from "../../lib/capture/submission";
import type { CaptureContext } from "../../lib/capture/types";
import { inboxKey } from "../../lib/inbox-key";
import { dayPlanKey } from "../../lib/day-plan-key";
import { myDayKey } from "../../lib/my-day-key";
import {
  taskDtoSchema,
  taskIdentifierSchema,
  type TaskCreateInput,
  type TaskDto,
} from "../../lib/tasks";
import { todayInBusinessTz } from "../../lib/time";
import { evictBoardTask, projectBoardKey } from "../project-board/cache";
import { teamKey } from "../team/cache";
import {
  lockProjectCache,
  projectCacheKey,
  restoreProjects,
  snapshotProjects,
  type ProjectCacheSnapshot,
} from "../projects/cache";
import {
  applyCaptureTaskCache,
  createOptimisticCaptureTask,
  removeCaptureTaskCache,
} from "./cache";
import type {
  CaptureController,
  CaptureDetails,
  CaptureProblem,
} from "./types";

const CaptureState = createContext<CaptureController | null>(null);
const CaptureControls = createContext<Pick<
  CaptureController,
  "online" | "open"
> | null>(null);
const emptyDetails = (): CaptureDetails => ({
  description: "",
  checklistText: "",
  isPrivate: false,
});

function subscribeOnline(changed: () => void) {
  window.addEventListener("online", changed);
  window.addEventListener("offline", changed);
  return () => {
    window.removeEventListener("online", changed);
    window.removeEventListener("offline", changed);
  };
}
const onlineSnapshot = () => navigator.onLine;
const serverOnline = () => true;

class CaptureApiError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  method = "GET",
  input?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(path, {
    method,
    signal,
    credentials: "same-origin",
    cache: "no-store",
    ...(input === undefined
      ? {}
      : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        }),
  });
  const value: unknown = await response.json();
  if (!response.ok) {
    const error =
      value && typeof value === "object" && "error" in value
        ? value.error
        : null;
    throw new CaptureApiError(
      error &&
        typeof error === "object" &&
        "code" in error &&
        typeof error.code === "string"
        ? error.code
        : "UNAVAILABLE",
    );
  }
  return schema.parse(value);
}

interface ContextSample {
  dto: CaptureContextDto;
  receivedAt: number;
}
/** Advance only an explicitly supplied server instant using elapsed client time. */
function currentContext(
  sample: ContextSample,
  locale: "en" | "ar",
): CaptureContext {
  const now = new Date(
    new Date(sample.dto.now).getTime() +
      Math.max(0, performance.now() - sample.receivedAt),
  );
  return {
    ...sample.dto,
    now,
    today: todayInBusinessTz(now),
    holidays: new Set(sample.dto.holidays),
    locale,
  };
}
interface Attempt {
  input: TaskCreateInput;
  temporaryId: string;
  context: CaptureContext;
  revision: number;
  undoWindowSeconds: number;
  undoRequested: boolean;
  task?: TaskDto;
  toast?: ToastHandle;
  undoBusy?: boolean;
}
interface OptimisticContext {
  snapshot: ProjectCacheSnapshot;
  release(): void;
}

export function CaptureProvider({
  actorId,
  children,
}: {
  actorId: string;
  children: ReactNode;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const t = useTranslations("Capture");
  const locale = useLocale() === "ar" ? "ar" : "en";
  const online = useSyncExternalStore(
    subscribeOnline,
    onlineSnapshot,
    serverOnline,
  );
  const [draft, setDraft] = useState(() => createCaptureDraft());
  const [details, setDetails] = useState(emptyDetails);
  const [problem, setProblem] = useState<CaptureProblem | null>(null);
  const [failedCount, setFailedCount] = useState(0);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [focusVersion, setFocusVersion] = useState(0);
  const [deniedSample, setDeniedSample] = useState<{
    sample: ContextSample | undefined;
  } | null>(null);
  const [, tick] = useState(0);
  const draftRef = useRef(draft);
  const detailsRef = useRef(details);
  const revision = useRef(0);
  const scope = useRef<string | null>(null);
  const submitting = useRef(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const retryAttempt = useRef<(attempt: Attempt) => Promise<boolean>>(
    async () => false,
  );
  const failedAttempts = useRef<Attempt[]>([]);
  const query = useQuery({
    queryKey: captureContextKey(actorId),
    enabled: online,
    refetchInterval: 60_000,
    queryFn: async ({ signal }): Promise<ContextSample> => {
      try {
        return {
          dto: await request(
            "/api/capture/context",
            captureContextDtoSchema,
            "GET",
            undefined,
            signal,
          ),
          receivedAt: performance.now(),
        };
      } catch (error) {
        if (
          error instanceof CaptureApiError &&
          ["UNAUTHENTICATED", "FORBIDDEN"].includes(error.code)
        )
          setDeniedSample({
            sample: client.getQueryData<ContextSample>(
              captureContextKey(actorId),
            ),
          });
        throw error;
      }
    },
  });
  const previousOnline = useRef(online);
  const { refetch } = query;
  useEffect(() => {
    const reconnected = online && !previousOnline.current;
    previousOnline.current = online;
    // Re-enabling a fresh query can race TanStack's global reconnect event.
    // Explicitly replace an older in-flight lookup after this observer is enabled.
    if (reconnected) void refetch({ cancelRefetch: true });
  }, [online, refetch]);
  useEffect(() => {
    const timer = window.setInterval(() => tick((value) => value + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const forbidden =
    (deniedSample !== null && deniedSample.sample === query.data) ||
    (query.error instanceof CaptureApiError &&
      ["UNAUTHENTICATED", "FORBIDDEN"].includes(query.error.code));
  const lookup = forbidden ? undefined : query.data?.dto;
  const context =
    query.data && !forbidden ? currentContext(query.data, locale) : undefined;
  const derived = context ? deriveCaptureDraft(draft, context) : undefined;
  function updateDraft(next: typeof draft) {
    revision.current++;
    draftRef.current = next;
    setDraft(next);
    setProblem(null);
  }
  const updateDetails = useCallback((next: CaptureDetails) => {
    revision.current++;
    detailsRef.current = next;
    setDetails(next);
    setProblem(null);
  }, []);
  const patchDetails = useCallback(
    (patch: Partial<CaptureDetails>) =>
      updateDetails({ ...detailsRef.current, ...patch }),
    [updateDetails],
  );
  async function refresh() {
    void client.invalidateQueries({ queryKey: inboxKey(actorId) });
    void client.invalidateQueries({ queryKey: myDayKey(actorId) });
    void client.invalidateQueries({ queryKey: dayPlanKey(actorId) });
    void client.invalidateQueries({ queryKey: teamKey(actorId) });
    void client.invalidateQueries({ queryKey: projectBoardKey(actorId) });
    await Promise.allSettled([
      client.invalidateQueries({ queryKey: projectCacheKey(actorId) }),
      client.invalidateQueries({ queryKey: captureContextKey(actorId) }),
    ]);
  }
  function undoAction(attempt: Attempt) {
    return attempt.undoWindowSeconds > 0
      ? {
          label: t("undo"),
          onClick: () => {
            void undo(attempt);
          },
        }
      : undefined;
  }
  const undoMutation = useMutation({
    mutationKey: ["capture-undo", actorId],
    mutationFn: (id: string) =>
      request(
        `/api/tasks/${encodeURIComponent(id)}`,
        z.object({ id: taskIdentifierSchema }).strict(),
        "DELETE",
      ),
  });
  async function undo(attempt: Attempt) {
    attempt.undoRequested = true;
    if (attempt.undoBusy) return;
    attempt.toast?.update({ message: t("undoing"), keepOpenOnAction: true });
    // A pending create has no authoritative ID yet. Its ACK continues this intent.
    if (!attempt.task) return;
    attempt.undoBusy = true;
    // The create may hold the cache lock while its acknowledged rows reread.
    // Undo needs the confirmed ID, not those GETs; leave mutations untouched.
    await Promise.allSettled([
      client.cancelQueries({ queryKey: projectCacheKey(actorId) }),
      client.cancelQueries({ queryKey: captureContextKey(actorId) }),
    ]);
    const release = await lockProjectCache(client);
    let snapshot: ProjectCacheSnapshot | undefined;
    try {
      if (!active.current) return;
      await client.cancelQueries({ queryKey: projectCacheKey(actorId) });
      snapshot = snapshotProjects(client, actorId);
      removeCaptureTaskCache(client, actorId, attempt.task.id);
      const removed = await undoMutation.mutateAsync(attempt.task.id);
      if (removed.id !== attempt.task.id)
        throw new CaptureApiError("UNAVAILABLE");
      await evictBoardTask(client, actorId, removed.id);
      attempt.toast?.update({ message: t("removed") });
      await refresh();
    } catch (error) {
      if (error instanceof CaptureApiError && error.code === "NOT_FOUND") {
        await evictBoardTask(client, actorId, attempt.task.id);
        attempt.toast?.update({ message: t("noLongerAvailable") });
        await refresh();
        return;
      }
      if (snapshot) restoreProjects(client, snapshot);
      const message = {
        message: t("undoFailed"),
        tone: "error" as const,
        keepOpenOnAction: true,
        action: {
          label: t("retry"),
          onClick: () => {
            void undo(attempt);
          },
        },
      };
      attempt.toast?.dismiss();
      attempt.toast = toast(message);
      // A pre-ACK Undo can skip create's reread; recover saved counts/People too.
      void refresh();
    } finally {
      attempt.undoBusy = false;
      release();
    }
  }
  const mutation = useMutation<TaskDto, Error, Attempt, OptimisticContext>({
    mutationKey: ["capture-create", actorId],
    mutationFn: (attempt) => {
      if (!active.current) throw new CaptureApiError("UNAUTHENTICATED");
      return request("/api/tasks", taskDtoSchema, "POST", attempt.input);
    },
    onMutate: async (attempt) => {
      const release = await lockProjectCache(client);
      try {
        if (!active.current) throw new CaptureApiError("UNAUTHENTICATED");
        await client.cancelQueries({ queryKey: projectCacheKey(actorId) });
        const snapshot = snapshotProjects(client, actorId);
        applyCaptureTaskCache(
          client,
          actorId,
          createOptimisticCaptureTask(
            actorId,
            attempt.input,
            attempt.temporaryId,
            attempt.context.now,
          ),
          { now: attempt.context.now },
        );
        attempt.toast = toast({
          message: t("adding"),
          duration:
            attempt.undoWindowSeconds > 0
              ? attempt.undoWindowSeconds * 1000
              : 5000,
          keepOpenOnAction: true,
          action: undoAction(attempt),
        });
        return { snapshot, release };
      } catch (error) {
        release();
        throw error;
      }
    },
    onSuccess: (task, attempt) => {
      attempt.task = task;
      if (failedAttempts.current.includes(attempt)) {
        failedAttempts.current = failedAttempts.current.filter(
          (failed) => failed !== attempt,
        );
        setFailedCount(failedAttempts.current.length);
        setProblem((previous) => (previous === "saveFailed" ? null : previous));
      }
      applyCaptureTaskCache(client, actorId, task, {
        now: attempt.context.now,
        replaceId: attempt.temporaryId,
      });
      if (revision.current === attempt.revision) {
        updateDraft(
          createCaptureDraft(
            "",
            scope.current ? { projectId: scope.current } : {},
          ),
        );
        updateDetails(emptyDetails());
        setFocusVersion((value) => value + 1);
      }
      if (!attempt.undoRequested) {
        attempt.toast?.dismiss();
        attempt.toast = toast({
          message: t(task.acceptance === "PENDING" ? "requested" : "added"),
          duration:
            attempt.undoWindowSeconds > 0
              ? attempt.undoWindowSeconds * 1000
              : 5000,
          keepOpenOnAction: true,
          action: undoAction(attempt),
        });
      }
    },
    onError: (_error, attempt, optimistic) => {
      if (optimistic) restoreProjects(client, optimistic.snapshot);
      if (!failedAttempts.current.includes(attempt))
        failedAttempts.current.push(attempt);
      setFailedCount(failedAttempts.current.length);
      if (revision.current === attempt.revision) setProblem("saveFailed");
      attempt.toast?.dismiss();
      attempt.toast = toast({
        message: t("saveFailed"),
        tone: "error",
        action: {
          label: t("retry"),
          onClick: () => {
            void retryAttempt.current(attempt);
          },
        },
      });
      void client.invalidateQueries({ queryKey: captureContextKey(actorId) });
    },
    onSettled: async (_task, error, attempt, optimistic) => {
      try {
        if (!error && !attempt.undoRequested) await refresh();
      } finally {
        optimistic?.release();
      }
    },
  });
  async function runAttempt(attempt: Attempt) {
    if (submitting.current) return false;
    if (attempt.task) return true;
    if (forbidden) {
      void query.refetch();
      return false;
    }
    if (!navigator.onLine) {
      setProblem("offline");
      return false;
    }
    submitting.current = true;
    setProblem(null);
    attempt.undoRequested = false;
    attempt.task = undefined;
    attempt.temporaryId = `capture-${crypto.randomUUID()}`;
    attempt.toast?.dismiss();
    try {
      await mutation.mutateAsync(attempt);
      if (attempt.undoRequested) await undo(attempt);
      return true;
    } catch {
      return false;
    } finally {
      submitting.current = false;
    }
  }
  useEffect(() => {
    retryAttempt.current = runAttempt;
  });
  async function submit() {
    if (submitting.current) return false;
    if (!navigator.onLine) {
      setProblem("offline");
      return false;
    }
    if (!query.data || forbidden) {
      void query.refetch();
      return false;
    }
    const fresh = currentContext(query.data, locale);
    const prepared = prepareCaptureSubmission(draftRef.current, fresh, {
      ...detailsRef.current,
      checklist: detailsRef.current.checklistText
        .split(/\r?\n/u)
        .map((line) => line.trim())
        .filter(Boolean),
    });
    if (!prepared.ok) {
      setProblem(prepared.reason);
      return false;
    }
    const attempt: Attempt = {
      input: prepared.input,
      temporaryId: `capture-${crypto.randomUUID()}`,
      context: fresh,
      revision: revision.current,
      undoWindowSeconds: query.data.dto.undoWindowSeconds,
      undoRequested: false,
    };
    return runAttempt(attempt);
  }
  const setProjectScope = useCallback((projectId: string | null) => {
    scope.current = projectId;
    // Route context is a default for a blank draft, never an edit to existing work.
    if (!draftRef.current.input.trim()) {
      const next = { ...draftRef.current, projectId: projectId ?? undefined };
      draftRef.current = next;
      setDraft(next);
    }
  }, []);
  const open = useCallback(() => {
    if (window.matchMedia("(min-width: 640px)").matches)
      document
        .getElementById("capture-input-desktop")
        ?.focus({ preventScroll: false });
    else setSheetOpen(true);
  }, []);
  const controls = useMemo(() => ({ online, open }), [online, open]);
  return (
    <CaptureState.Provider
      value={{
        actorId,
        lookup,
        context,
        draft,
        derived,
        details,
        online,
        loading: query.isPending,
        contextError: query.isError,
        problem,
        hasFailedSave: failedCount > 0,
        saving: mutation.isPending,
        sheetOpen,
        focusVersion,
        editInput: (input) =>
          updateDraft(editCaptureDraft(draftRef.current, input)),
        patchDetails,
        chooseReference: (kind, id, appendSpace = false) => {
          if (!context) return;
          let next = draftRef.current;
          if (appendSpace) {
            const marker = kind === "person" ? "@" : "#";
            const input = next.input.endsWith(marker)
              ? next.input.slice(0, -1)
              : next.input;
            next = editCaptureDraft(
              next,
              /\s$/u.test(input) ? input : `${input} `,
            );
          }
          try {
            updateDraft(chooseCaptureReference(next, kind, id, context));
          } catch {
            setProblem("unresolved");
            void query.refetch();
          }
        },
        makeLiteral: (kind) => {
          if (context)
            updateDraft(makeCaptureLiteral(draftRef.current, kind, context));
        },
        submit,
        retryFailed: () =>
          failedAttempts.current[0]
            ? runAttempt(failedAttempts.current[0])
            : Promise.resolve(false),
        discardFailed: () => {
          const discarded = failedAttempts.current.shift();
          discarded?.toast?.dismiss();
          setFailedCount(failedAttempts.current.length);
          if (!failedAttempts.current.length)
            setProblem((previous) =>
              previous === "saveFailed" ? null : previous,
            );
        },
        retryContext: () => {
          void query.refetch();
        },
        open,
        close: () => setSheetOpen(false),
        setProjectScope,
      }}
    >
      <CaptureControls.Provider value={controls}>
        {children}
      </CaptureControls.Provider>
    </CaptureState.Provider>
  );
}

export function useCapture() {
  const state = useContext(CaptureState);
  if (!state) throw new Error("CaptureProvider is required.");
  return state;
}

export function useCaptureControls() {
  const controls = useContext(CaptureControls);
  if (!controls) throw new Error("CaptureProvider is required.");
  return controls;
}
