"use client";

import { useQuery } from "@tanstack/react-query";
import type { ZodType } from "zod";
import type { Role } from "../../generated/prisma/client";
import {
  teamDirectoryDtoSchema,
  teamPersonDtoSchema,
  teamStatsCapabilityHeader,
  type TeamDirectoryDto,
  type TeamPersonDto,
} from "../../lib/team";
import { useCapture } from "../capture/provider";
import { teamKey } from "./cache";

function useTeamRead<T extends { actorId: string }>({
  actorId,
  actorRole,
  resource,
  path,
  schema,
  initialData,
  headers,
  valid,
}: {
  actorId: string;
  actorRole: Role;
  resource: readonly string[];
  path: string;
  schema: ZodType<T>;
  initialData?: T;
  headers?: HeadersInit;
  valid?(data: T): boolean;
}) {
  const { online } = useCapture();
  const query = useQuery({
    queryKey: [...teamKey(actorId), actorRole, ...resource],
    enabled: online,
    initialData,
    refetchOnMount: "always",
    refetchInterval: 60_000,
    queryFn: async ({ signal }) => {
      const response = await fetch(path, {
        signal,
        cache: "no-store",
        headers,
      });
      if ([401, 403, 404].includes(response.status)) return null;
      if (!response.ok) throw new Error("Team read failed.");
      const data = schema.parse(await response.json());
      return data.actorId === actorId && (valid?.(data) ?? true) ? data : null;
    },
  });
  return { ...query, online };
}

export function useTeamDirectory(
  actorId: string,
  actorRole: Role,
  initialData?: TeamDirectoryDto,
) {
  return useTeamRead({
    actorId,
    actorRole,
    resource: ["directory"],
    path: "/api/team",
    schema: teamDirectoryDtoSchema,
    initialData,
  });
}

export function useTeamPerson(
  actorId: string,
  actorRole: Role,
  userId: string,
  initialData?: TeamPersonDto,
) {
  return useTeamRead({
    actorId,
    actorRole,
    resource: ["person", userId],
    path: `/api/team/${encodeURIComponent(userId)}`,
    schema: teamPersonDtoSchema,
    headers: { [teamStatsCapabilityHeader]: "1" },
    initialData,
    valid: ({ person }) => person.id === userId,
  });
}
