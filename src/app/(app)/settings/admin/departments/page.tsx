import { forbidden, redirect } from "next/navigation";
import { DepartmentSettingsScreen } from "../../../../../features/settings/department-settings-screen";
import { can } from "../../../../../server/auth/permissions";
import { requireCompletedEntry } from "../../../../../server/entry-context";
import { getAdminSettings } from "../../../../../server/services/admin-settings";
import { TaskError } from "../../../../../server/services/task-transaction";

export default async function DepartmentSettingsPage() {
  const { actor } = await requireCompletedEntry();
  if (!can(actor, "admin.manage")) forbidden();

  const { db } = await import("../../../../../server/db");
  const { departments } = await getAdminSettings(db, actor).catch((error) => {
    if (error instanceof TaskError && error.code === "UNAUTHENTICATED")
      redirect("/sign-in");
    if (error instanceof TaskError && error.code === "FORBIDDEN") forbidden();
    throw error;
  });

  return (
    <DepartmentSettingsScreen
      key={actor.id}
      actorId={actor.id}
      initial={departments}
    />
  );
}
