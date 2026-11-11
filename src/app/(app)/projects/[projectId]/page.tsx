import { notFound } from "next/navigation";
import { RoutePlaceholder } from "../../../../components/shell/route-placeholder";
import { requireCompletedEntry } from "../../../../server/entry-context";
import { readProjectHeading } from "../../../../server/services/shell";

export default async function ProjectPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { actor } = await requireCompletedEntry();
  const { projectId } = await params;
  const { db } = await import("../../../../server/db");
  const project = await readProjectHeading(db, actor, projectId);
  if (!project) notFound();
  return <RoutePlaceholder page="projects" title={project.name} />;
}
