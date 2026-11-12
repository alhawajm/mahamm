import { forbidden, notFound, redirect } from "next/navigation";
import {
  ProjectScreen,
  ProjectFailure,
} from "../../../../features/projects/project-screens";
import { systemClock } from "../../../../lib/clock";
import type {
  ProjectDetailDto,
  ProjectListDto,
} from "../../../../lib/projects";
import { requireCompletedEntry } from "../../../../server/entry-context";
import {
  getProject,
  listProjects,
  ProjectError,
} from "../../../../server/services/projects";

export default async function ProjectPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { actor } = await requireCompletedEntry();
  const { projectId } = await params;
  const { db } = await import("../../../../server/db");
  let result: [ProjectDetailDto, ProjectListDto] | null = null;
  // Resolve access/resource failures before rendering any loading boundary (D-46).
  try {
    // Resolve the required resource before auxiliary form options can fail.
    const project = await getProject(db, actor, projectId, {}, systemClock);
    const options = await listProjects(db, actor, {}, systemClock);
    result = [project, options];
  } catch (error) {
    if (error instanceof ProjectError && error.code === "NOT_FOUND") notFound();
    if (error instanceof ProjectError && error.code === "UNAUTHENTICATED")
      redirect("/sign-in");
    if (error instanceof ProjectError && error.code === "FORBIDDEN")
      forbidden();
  }
  if (!result) return <ProjectFailure />;
  const [project, options] = result;
  return (
    <ProjectScreen actorId={actor.id} initialData={project} options={options} />
  );
}
