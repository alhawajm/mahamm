"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  attachmentActorHeader,
  attachmentFileSchema,
  attachmentFileNameHeader,
  attachmentListSchema,
  attachmentUploadIdHeader,
  type AttachmentFile,
  type AttachmentList,
} from "../../lib/attachments";
import { MyDayApiError, taskApiError } from "../my-day/data";

export type AttachmentUpload = { id: string; file: File };

export function attachmentStatus(error: unknown) {
  return error instanceof MyDayApiError ? error.status : 0;
}

export function taskAttachmentPath(taskId: string, attachmentId?: string) {
  const list = `/api/tasks/${encodeURIComponent(taskId)}/attachments`;
  return attachmentId ? `${list}/${encodeURIComponent(attachmentId)}` : list;
}

export function useDetailAttachments(
  actorId: string,
  taskId: string,
  online: boolean,
) {
  const client = useQueryClient();
  const queryKey = ["task-attachments", actorId, taskId] as const;
  const exact = { queryKey, exact: true };
  const headers = { [attachmentActorHeader]: actorId };
  const path = taskAttachmentPath(taskId);
  const list = useQuery({
    queryKey,
    enabled: online,
    refetchOnMount: "always",
    refetchInterval: 60_000,
    queryFn: async ({ signal }): Promise<AttachmentList | null> => {
      const response = await fetch(path, {
        cache: "no-store",
        headers,
        signal,
      });
      if ([401, 403, 404].includes(response.status)) return null;
      if (!response.ok) throw await taskApiError(response);
      return attachmentListSchema.parse(await response.json());
    },
  });
  const upload = useMutation({
    gcTime: 0,
    mutationFn: async ({ id, file }: AttachmentUpload) => {
      const response = await fetch(path, {
        method: "POST",
        cache: "no-store",
        headers: {
          ...headers,
          "Content-Type": file.type || "application/octet-stream",
          [attachmentFileNameHeader]: encodeURIComponent(file.name),
          [attachmentUploadIdHeader]: id,
        },
        body: file,
      });
      if (!response.ok) throw await taskApiError(response);
      return attachmentFileSchema.parse(await response.json());
    },
    onSuccess: (added) => {
      client.setQueryData<AttachmentList | null>(
        queryKey,
        (current) =>
          current && {
            ...current,
            files: [
              added,
              ...current.files.filter(({ id }) => id !== added.id),
            ],
          },
      );
    },
    onError: async (error) => {
      if ([401, 403, 404].includes(attachmentStatus(error))) {
        await client.cancelQueries(exact);
        client.setQueryData(queryKey, null);
      }
    },
  });
  const remove = useMutation({
    mutationFn: async ({ id }: AttachmentFile) => {
      const response = await fetch(taskAttachmentPath(taskId, id), {
        method: "DELETE",
        cache: "no-store",
        headers,
      });
      if (!response.ok) throw await taskApiError(response);
    },
    onMutate: async ({ id }) => {
      await client.cancelQueries(exact);
      const previous = client.getQueryData<AttachmentList | null>(queryKey);
      if (!previous) return;
      const shown = client.setQueryData<AttachmentList | null>(
        queryKey,
        () => ({
          ...previous,
          files: previous.files.filter((file) => file.id !== id),
        }),
      );
      return { previous, shown };
    },
    onError: async (error, _file, context) => {
      if ([401, 403, 404].includes(attachmentStatus(error))) {
        await client.cancelQueries(exact);
        client.setQueryData(queryKey, null);
      } else if (context) {
        client.setQueryData<AttachmentList | null>(queryKey, (current) =>
          current === context.shown ? context.previous : current,
        );
      }
    },
    onSettled: () => {
      void client.invalidateQueries(exact);
    },
  });
  return {
    list,
    upload,
    remove,
    refresh: () => client.invalidateQueries(exact),
  };
}
