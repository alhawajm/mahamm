import { forbidden, redirect } from "next/navigation";
import { AdminSystemScreen } from "../../../../../features/settings/admin-system-screen";
import { can } from "../../../../../server/auth/permissions";
import { requireCompletedEntry } from "../../../../../server/entry-context";
import { getMailRuntime } from "../../../../../server/notify/mail-runtime";
import { getAdminSystem } from "../../../../../server/services/admin-system";
import { TaskError } from "../../../../../server/services/task-transaction";

export default async function AdminSystemPage() {
  const { actor } = await requireCompletedEntry();
  if (!can(actor, "admin.manage")) forbidden();

  const { db } = await import("../../../../../server/db");
  const initialData = await getAdminSystem(db, actor).catch((error) => {
    if (error instanceof TaskError && error.code === "UNAUTHENTICATED")
      redirect("/sign-in");
    if (error instanceof TaskError && error.code === "FORBIDDEN") forbidden();
    return undefined;
  });

  return (
    <AdminSystemScreen
      key={actor.id}
      actorId={actor.id}
      initialData={initialData}
      emailAvailable={Boolean(getMailRuntime())}
    />
  );
}
