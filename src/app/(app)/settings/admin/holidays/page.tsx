import { forbidden, redirect } from "next/navigation";
import { HolidaySettingsScreen } from "../../../../../features/settings/holiday-settings-screen";
import { can } from "../../../../../server/auth/permissions";
import { requireCompletedEntry } from "../../../../../server/entry-context";
import { getAdminHolidays } from "../../../../../server/services/admin-holidays";
import { TaskError } from "../../../../../server/services/task-transaction";

export default async function HolidaySettingsPage() {
  const { actor } = await requireCompletedEntry();
  if (!can(actor, "admin.manage")) forbidden();

  const { db } = await import("../../../../../server/db");
  const initial = await getAdminHolidays(db, actor).catch((error) => {
    if (error instanceof TaskError && error.code === "UNAUTHENTICATED")
      redirect("/sign-in");
    if (error instanceof TaskError && error.code === "FORBIDDEN") forbidden();
    return undefined;
  });
  return (
    <HolidaySettingsScreen
      key={actor.id}
      actorId={actor.id}
      initial={initial}
    />
  );
}
