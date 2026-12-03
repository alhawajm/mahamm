import { headers } from "next/headers";
import { forbidden, redirect } from "next/navigation";
import {
  ProjectsScreen,
  ProjectFailure,
} from "../../../features/projects/project-screens";
import type { ProjectListDto } from "../../../lib/projects";
import { todayInBusinessTz } from "../../../lib/time";
import { requireCompletedEntry } from "../../../server/entry-context";
import { requestClock } from "../../../server/request-clock";
import { listProjects, ProjectError } from "../../../server/services/projects";

export default async function ProjectsPage() {
  const { actor } = await requireCompletedEntry();
  const { db } = await import("../../../server/db");
  const clock = requestClock(await headers());
  let data: ProjectListDto | null = null;
  try {
    data = await listProjects(db, actor, {}, clock);
  } catch (error) {
    if (error instanceof ProjectError && error.code === "UNAUTHENTICATED")
      redirect("/sign-in");
    if (error instanceof ProjectError && error.code === "FORBIDDEN")
      forbidden();
  }
  return data ? (
    <ProjectsScreen
      actorId={actor.id}
      initialData={data}
      today={todayInBusinessTz(clock.now())}
    />
  ) : (
    <ProjectFailure />
  );
}
