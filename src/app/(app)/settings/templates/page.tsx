import { forbidden } from "next/navigation";
import { EventTemplatesScreen } from "../../../../features/settings/event-templates-screen";
import { can } from "../../../../server/auth/permissions";
import { requireCompletedEntry } from "../../../../server/entry-context";
import { listEventTemplateEditorEntries } from "../../../../server/services/event-templates";
import { ProjectError } from "../../../../server/services/project-transaction";

export default async function EventTemplatesPage() {
  const { actor } = await requireCompletedEntry();
  if (!can(actor, "template.edit")) forbidden();
  const { db } = await import("../../../../server/db");
  const entries = await listEventTemplateEditorEntries(db, actor).catch(
    (error) => {
      if (error instanceof ProjectError && error.code === "FORBIDDEN")
        forbidden();
      throw error;
    },
  );
  return (
    <EventTemplatesScreen key={actor.id} actorId={actor.id} initial={entries} />
  );
}
