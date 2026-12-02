import { forbidden, redirect } from "next/navigation";
import { AdminThresholdsScreen } from "../../../../../features/settings/admin-thresholds-screen";
import { can } from "../../../../../server/auth/permissions";
import { requireCompletedEntry } from "../../../../../server/entry-context";
import { getAdminThresholds } from "../../../../../server/services/admin-thresholds";
import { TaskError } from "../../../../../server/services/task-transaction";

export default async function AdminThresholdsPage() {
  const { actor } = await requireCompletedEntry();
  if (!can(actor, "admin.manage")) forbidden();
  const { db } = await import("../../../../../server/db");
  const initial = await getAdminThresholds(db, actor).catch((error) => {
    if (error instanceof TaskError && error.code === "FORBIDDEN") forbidden();
    if (error instanceof TaskError && error.code === "UNAUTHENTICATED")
      redirect("/sign-in");
    throw error;
  });
  return (
    <AdminThresholdsScreen
      key={actor.id}
      actorId={actor.id}
      initial={initial}
    />
  );
}
