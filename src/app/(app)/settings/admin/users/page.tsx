import { forbidden, redirect } from "next/navigation";
import { UserSettingsScreen } from "../../../../../features/settings/user-settings-screen";
import { can } from "../../../../../server/auth/permissions";
import { requireCompletedEntry } from "../../../../../server/entry-context";
import { getAdminSettings } from "../../../../../server/services/admin-settings";
import { TaskError } from "../../../../../server/services/task-transaction";

export default async function UserSettingsPage() {
  const { actor } = await requireCompletedEntry();
  if (!can(actor, "admin.manage")) forbidden();
  const { db } = await import("../../../../../server/db");
  const settings = await getAdminSettings(db, actor).catch((error) => {
    if (error instanceof TaskError && error.code === "FORBIDDEN") forbidden();
    if (error instanceof TaskError && error.code === "UNAUTHENTICATED")
      redirect("/sign-in");
    throw error;
  });

  return (
    <UserSettingsScreen key={actor.id} actorId={actor.id} initial={settings} />
  );
}
