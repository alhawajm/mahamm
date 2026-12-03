import { headers } from "next/headers";
import { forbidden, notFound, redirect } from "next/navigation";
import {
  ProjectScreen,
  ProjectFailure,
} from "../../../../features/projects/project-screens";
import type { ProjectView } from "../../../../lib/project-view";
import type {
  ProjectDetailDto,
  ProjectListDto,
} from "../../../../lib/projects";
import { todayInBusinessTz } from "../../../../lib/time";
import { requireCompletedEntry } from "../../../../server/entry-context";
import { requestClock } from "../../../../server/request-clock";
import { getOwnProjectView } from "../../../../server/services/project-view";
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
  const clock = requestClock(await headers());
  let result: [ProjectDetailDto, ProjectListDto, ProjectView] | null = null;
  // Resolve access/resource failures before rendering any loading boundary (D-46).
  try {
    // Resolve the required resource before auxiliary form options can fail.
    const project = await getProject(db, actor, projectId, {}, clock);
    const [options, preference] = await Promise.all([
      listProjects(db, actor, {}, clock),
      getOwnProjectView(db, actor),
    ]);
    result = [project, options, preference.projectView];
  } catch (error) {
    if (error instanceof ProjectError && error.code === "NOT_FOUND") notFound();
    if (error instanceof ProjectError && error.code === "UNAUTHENTICATED")
      redirect("/sign-in");
    if (error instanceof ProjectError && error.code === "FORBIDDEN")
      forbidden();
  }
  if (!result) return <ProjectFailure />;
  const [project, options, initialView] = result;
  return (
    <ProjectScreen
      actorId={actor.id}
      initialData={project}
      initialView={initialView}
      options={options}
      today={todayInBusinessTz(clock.now())}
    />
  );
}
