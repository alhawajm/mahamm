"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import type { z } from "zod";
import { useToast } from "../../components/ui/overlays";
import { captureContextKey } from "../../lib/capture-context-key";
import {
  eventPlanActorHeader,
  eventPlanAssignmentResultSchema,
  eventPlanCreateResultSchema,
  eventPlanPreviewSchema,
  eventPlanSchema,
  type EventPlan,
  type EventPlanCreateInput,
} from "../../lib/event-plan";
import {
  eventTemplateActorHeader,
  eventTemplateCatalogSchema,
} from "../../lib/event-templates";
import { inboxKey } from "../../lib/inbox-key";
import { myDayKey } from "../../lib/my-day-key";
import {
  projectDeletedDtoSchema,
  projectDetailDtoSchema,
  projectDtoSchema,
  projectListDtoSchema,
  type ProjectCreateInput,
  type ProjectDetailDto,
  type ProjectDto,
  type ProjectListDto,
  type ProjectListInput,
  type ProjectTaskFilters,
  type ProjectUpdateInput,
} from "../../lib/projects";
import { projectBoardKey } from "../project-board/cache";
import {
  lockProjectCache,
  projectCacheKey,
  restoreProjects,
  snapshotProjects,
  updateProjectCache,
  type ProjectCacheSnapshot,
} from "./cache";

const codes = [
  "INVALID_INPUT",
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "NOT_FOUND",
  "CONFLICT",
  "UNAVAILABLE",
] as const;
type ErrorCode = (typeof codes)[number];
export class ProjectApiError extends Error {
  constructor(readonly code: ErrorCode) {
    super(code);
    this.name = "ProjectApiError";
  }
}

export function hidesCachedProjectContent(error: unknown) {
  return (
    error instanceof ProjectApiError &&
    ["UNAUTHENTICATED", "FORBIDDEN", "NOT_FOUND"].includes(error.code)
  );
}

async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
  headers?: Record<string, string>,
): Promise<T> {
  try {
    const response = await fetch(path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      signal,
      headers: {
        ...headers,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body !== undefined
        ? {
            body: JSON.stringify(body),
          }
        : {}),
    });
    const value: unknown = await response.json();
    if (!response.ok) {
      const code =
        value &&
        typeof value === "object" &&
        "error" in value &&
        value.error &&
        typeof value.error === "object" &&
        "code" in value.error
          ? value.error.code
          : null;
      throw new ProjectApiError(
        codes.includes(code as ErrorCode) ? (code as ErrorCode) : "UNAVAILABLE",
      );
    }
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw new ProjectApiError("UNAVAILABLE");
    return parsed.data;
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error instanceof ProjectApiError) throw error;
    throw new ProjectApiError("UNAVAILABLE");
  }
}

function search(values: Record<string, unknown>) {
  const result = new URLSearchParams();
  for (const [key, value] of Object.entries(values))
    if (value !== undefined && value !== false) result.set(key, String(value));
  const query = result.toString();
  return query ? `?${query}` : "";
}
export function useProjects(
  actorId: string,
  initialData: ProjectListDto,
  filters: ProjectListInput,
) {
  return useQuery({
    queryKey: [...projectCacheKey(actorId), "list", filters],
    queryFn: ({ signal }) =>
      request(
        `/api/projects${search(filters)}`,
        projectListDtoSchema,
        "GET",
        undefined,
        signal,
      ),
    initialData:
      !filters.departmentId && !filters.type && !filters.mine
        ? initialData
        : undefined,
  });
}
export function useProject(
  actorId: string,
  initialData: ProjectDetailDto,
  filters: ProjectTaskFilters,
  enabled = true,
) {
  return useQuery({
    queryKey: [...projectCacheKey(actorId), "detail", initialData.id, filters],
    enabled,
    queryFn: ({ signal }) =>
      request(
        `/api/projects/${encodeURIComponent(initialData.id)}${search(filters)}`,
        projectDetailDtoSchema,
        "GET",
        undefined,
        signal,
      ),
    initialData:
      !filters.ownerId && !filters.due && !filters.blocked
        ? initialData
        : undefined,
  });
}

async function readEventData<T extends { actorId: string }>(
  path: string,
  schema: z.ZodType<T>,
  actorId: string,
  signal: AbortSignal,
  actorHeader = eventPlanActorHeader,
) {
  const data = await request(path, schema, "GET", undefined, signal, {
    [actorHeader]: actorId,
  });
  if (data.actorId !== actorId) throw new ProjectApiError("FORBIDDEN");
  return data;
}

export function useEventTemplates(actorId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["event-templates", actorId],
    enabled,
    gcTime: 0,
    queryFn: ({ signal }) =>
      readEventData(
        "/api/event-templates",
        eventTemplateCatalogSchema,
        actorId,
        signal,
        eventTemplateActorHeader,
      ),
  });
}

export function useEventTemplatePreview(
  actorId: string,
  templateId: string,
  date: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ["event-template-preview", actorId, templateId, date],
    enabled: enabled && Boolean(templateId && date),
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const data = await readEventData(
        `/api/event-templates/${encodeURIComponent(templateId)}/preview${search({ date })}`,
        eventPlanPreviewSchema,
        actorId,
        signal,
      );
      if (data.templateId !== templateId || data.date !== date)
        throw new ProjectApiError("UNAVAILABLE");
      return data;
    },
  });
}

const eventPlanKey = (actorId: string, projectId: string) => [
  "event-plan",
  actorId,
  projectId,
];
const eventPlanPath = (projectId: string) =>
  `/api/projects/${encodeURIComponent(projectId)}/event-plan`;

export function useProjectEventPlan(
  actorId: string,
  projectId: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: eventPlanKey(actorId, projectId),
    enabled,
    gcTime: 0,
    queryFn: ({ signal }) =>
      readEventData(eventPlanPath(projectId), eventPlanSchema, actorId, signal),
  });
}

export function useAssignEventStep(actorId: string, projectId: string) {
  const client = useQueryClient();
  const toast = useToast();
  const t = useTranslations("EventPlan");
  const queryKey = eventPlanKey(actorId, projectId);
  return useMutation({
    networkMode: "always",
    mutationFn: (input: { stepId: string; ownerId: string }) =>
      request(
        eventPlanPath(projectId),
        eventPlanAssignmentResultSchema,
        "POST",
        input,
        undefined,
        {
          [eventPlanActorHeader]: actorId,
        },
      ),
    onMutate: async ({ stepId }) => {
      await client.cancelQueries({ queryKey });
      const before = client.getQueryData<EventPlan>(queryKey);
      if (before)
        client.setQueryData<EventPlan>(queryKey, {
          ...before,
          items: before.items.filter(({ id }) => id !== stepId),
        });
      return before;
    },
    onError: (_error, _input, before) => {
      if (before) client.setQueryData(queryKey, before);
      toast({ message: t("assignmentFailed"), tone: "error" });
    },
    onSuccess: (_result, { ownerId }) => {
      toast({
        message: t(ownerId === actorId ? "assigned" : "requestSent"),
      });
    },
    onSettled: async (_result, error) => {
      const refreshes = [client.invalidateQueries({ queryKey })];
      if (!error) {
        refreshes.push(
          ...[
            projectCacheKey(actorId),
            projectBoardKey(actorId, projectId),
            myDayKey(actorId),
            inboxKey(actorId),
          ].map((key) => client.invalidateQueries({ queryKey: key })),
        );
      }
      await Promise.all(refreshes);
    },
  });
}

const errorKeys: Record<
  ErrorCode,
  | "invalidInput"
  | "unauthenticated"
  | "forbidden"
  | "notFound"
  | "conflict"
  | "unavailable"
> = {
  INVALID_INPUT: "invalidInput",
  UNAUTHENTICATED: "unauthenticated",
  FORBIDDEN: "forbidden",
  NOT_FOUND: "notFound",
  CONFLICT: "conflict",
  UNAVAILABLE: "unavailable",
};
export function projectErrorKey(error: unknown) {
  return errorKeys[
    error instanceof ProjectApiError ? error.code : "UNAVAILABLE"
  ];
}
type MutationContext = { snapshot: ProjectCacheSnapshot; release: () => void };

function useProjectCommand<Variables extends { retry?: () => void }, Result>(
  actorId: string,
  options: {
    command: (variables: Variables) => Promise<Result>;
    optimistic: (variables: Variables) => void;
    confirmed?: (result: Result, variables: Variables) => void;
    message: (result: Result, variables: Variables) => string;
    refresh?: (variables: Variables) => boolean;
    refreshCapture?: boolean;
    remove?: boolean;
  },
) {
  const client = useQueryClient();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const removalDestination =
    pathname === "/projects" && search ? `/projects?${search}` : "/projects";
  const toast = useToast();
  const t = useTranslations("Projects");
  const errors = useTranslations("ProjectErrors");
  const mutation = useMutation<
    Result,
    ProjectApiError,
    Variables,
    MutationContext
  >({
    mutationKey: projectCacheKey(actorId),
    mutationFn: options.command,
    networkMode: "always",
    onMutate: async (variables) => {
      const release = await lockProjectCache(client);
      try {
        await client.cancelQueries({ queryKey: projectCacheKey(actorId) });
        const snapshot = snapshotProjects(client, actorId);
        options.optimistic(variables);
        return { snapshot, release };
      } catch (error) {
        release();
        throw error;
      }
    },
    onError: (error, variables, context) => {
      if (context) restoreProjects(client, context.snapshot);
      toast({
        message: errors(projectErrorKey(error)),
        tone: "error",
        action: variables.retry
          ? {
              label: t("retry"),
              onClick: variables.retry,
            }
          : undefined,
      });
    },
    onSuccess: (result, variables) => {
      options.confirmed?.(result, variables);
      toast({ message: options.message(result, variables) });
      if (options.remove) {
        // Discard pending detail/refresh work and reread the sidebar after deletion.
        window.location.replace(removalDestination);
        return;
      }
      if (!options.refresh || options.refresh(variables)) router.refresh();
    },
    onSettled: async (_result, error, _variables, context) => {
      try {
        const refreshes = [
          client.invalidateQueries({
            queryKey: options.remove
              ? [...projectCacheKey(actorId), "list"]
              : projectCacheKey(actorId),
          }),
          ...(options.remove
            ? []
            : [
                client.invalidateQueries({
                  queryKey: projectBoardKey(actorId),
                }),
                client.invalidateQueries({ queryKey: ["event-plan", actorId] }),
              ]),
        ];
        if (!error && options.refreshCapture) {
          const capture = { queryKey: captureContextKey(actorId), exact: true };
          // Replace a lookup that started before the project change, even on first load.
          refreshes.push(
            client
              .cancelQueries(capture)
              .then(() => client.invalidateQueries(capture)),
          );
        }
        const refreshed = Promise.all(refreshes);
        // Failures must reach the form immediately; a background reread can recover.
        if (error) void refreshed.catch(() => undefined);
        else await refreshed;
      } finally {
        context?.release();
      }
    },
  });
  return mutation;
}

type Save = {
  id?: string;
  input: ProjectCreateInput | ProjectUpdateInput;
  eventPlan?: EventPlanCreateInput;
  retry?: () => void;
};
type Pin = { project: ProjectDto; pinned: boolean; retry?: () => void };
type Archive = { project: ProjectDto; archived: boolean; retry?: () => void };
type Remove = { project: ProjectDto; retry?: () => void };

export function useProjectActions(actorId: string, options: ProjectListDto) {
  const client = useQueryClient();
  const t = useTranslations("Projects");
  const planText = useTranslations("EventPlan");
  const confirm = (project: ProjectDto) =>
    updateProjectCache(client, actorId, project.id, () => project, project);
  const save = useProjectCommand<Save, ProjectDto>(actorId, {
    command: async ({ id, input, eventPlan }) => {
      if (eventPlan) {
        const { project } = await request(
          "/api/projects/event-plan",
          eventPlanCreateResultSchema,
          "POST",
          eventPlan,
          undefined,
          {
            [eventPlanActorHeader]: actorId,
          },
        );
        return project;
      }
      return request(
        id ? `/api/projects/${encodeURIComponent(id)}` : "/api/projects",
        projectDtoSchema,
        id ? "PATCH" : "POST",
        input,
      );
    },
    optimistic: ({ id, input }) => {
      if (!id) return;
      updateProjectCache(client, actorId, id, (project) => ({
        ...project,
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        ...(input.type !== undefined ? { type: input.type } : {}),
        ...(input.eventDate !== undefined
          ? { eventDate: input.eventDate }
          : {}),
        owner:
          options.owners.find((owner) => owner.id === input.ownerId) ??
          project.owner,
        departments: input.departmentIds
          ? options.departments.filter((department) =>
              input.departmentIds?.includes(department.id),
            )
          : project.departments,
      }));
    },
    confirmed: (project, { eventPlan }) => {
      confirm(project);
      if (eventPlan) {
        void client.invalidateQueries({ queryKey: myDayKey(actorId) });
        void client.invalidateQueries({ queryKey: inboxKey(actorId) });
      }
    },
    message: (_project, { id, eventPlan }) =>
      eventPlan ? planText("created") : t(id ? "saved" : "created"),
    refreshCapture: true,
    // The form opens the newly created server ID; a concurrent refresh can cancel it.
    refresh: ({ id }) => Boolean(id),
  });
  const pin = useProjectCommand<Pin, ProjectDto>(actorId, {
    command: ({ project, pinned }) =>
      request(
        `/api/projects/${encodeURIComponent(project.id)}/pin`,
        projectDtoSchema,
        "POST",
        { pinned },
      ),
    optimistic: ({ project, pinned }) =>
      updateProjectCache(client, actorId, project.id, (previous) => ({
        ...previous,
        pinned,
      })),
    confirmed: confirm,
    message: (_project, { pinned }) => t(pinned ? "pinned" : "unpinned"),
  });
  const archive = useProjectCommand<Archive, ProjectDto>(actorId, {
    command: ({ project, archived }) =>
      request(
        `/api/projects/${encodeURIComponent(project.id)}/archive`,
        projectDtoSchema,
        "POST",
        { archived },
      ),
    optimistic: ({ project, archived }) =>
      updateProjectCache(client, actorId, project.id, (previous) => ({
        ...previous,
        status: archived ? "ARCHIVED" : "ACTIVE",
      })),
    confirmed: confirm,
    message: (_project, { archived }) => t(archived ? "archived" : "restored"),
    refreshCapture: true,
  });
  const remove = useProjectCommand<Remove, { id: string }>(actorId, {
    command: ({ project }) =>
      request(
        `/api/projects/${encodeURIComponent(project.id)}`,
        projectDeletedDtoSchema,
        "DELETE",
      ),
    optimistic: ({ project }) =>
      updateProjectCache(client, actorId, project.id, () => null),
    message: () => t("deleted"),
    remove: true,
  });
  return { save, pin, archive, remove };
}
