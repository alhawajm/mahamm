import { forbidden, redirect } from "next/navigation";
import {
  ProjectsScreen,
  ProjectFailure,
} from "../../../features/projects/project-screens";
import { systemClock } from "../../../lib/clock";
import type { ProjectListDto } from "../../../lib/projects";
import { requireCompletedEntry } from "../../../server/entry-context";
import { listProjects, ProjectError } from "../../../server/services/projects";

export default async function ProjectsPage() {
  const { actor } = await requireCompletedEntry();
  const { db } = await import("../../../server/db");
  let data: ProjectListDto | null = null;
  try {
    data = await listProjects(db, actor, {}, systemClock);
  } catch (error) {
    if (error instanceof ProjectError && error.code === "UNAUTHENTICATED")
      redirect("/sign-in");
    if (error instanceof ProjectError && error.code === "FORBIDDEN")
      forbidden();
  }
  return data ? (
    <ProjectsScreen actorId={actor.id} initialData={data} />
  ) : (
    <ProjectFailure />
  );
}
