import { forbidden, redirect } from "next/navigation";
import { PersonalSettingsScreen } from "../../../features/settings/personal-settings-screen";
import { readAuthEnvironment } from "../../../server/auth/environment";
import { can } from "../../../server/auth/permissions";
import { requireCompletedEntry } from "../../../server/entry-context";
import { getOwnPersonalSettings } from "../../../server/services/personal-settings";
import { canIssuePersonalInvitations } from "../../../server/services/personal-invitations";
import { getProblemReportMailto } from "../../../server/services/problem-reports";
import { TaskError } from "../../../server/services/task-transaction";

export default async function SettingsPage() {
  const { actor } = await requireCompletedEntry();
  const { db } = await import("../../../server/db");
  const [settings, canInvite, problemReportMailto] = await Promise.all([
    getOwnPersonalSettings(db, actor),
    readAuthEnvironment(process.env).personal
      ? canIssuePersonalInvitations(db, actor)
      : false,
    getProblemReportMailto(db),
  ]).catch((error) => {
    if (error instanceof TaskError && error.code === "UNAUTHENTICATED")
      redirect("/sign-in");
    if (error instanceof TaskError && error.code === "FORBIDDEN") forbidden();
    throw error;
  });
  return (
    <PersonalSettingsScreen
      key={actor.id}
      actorId={actor.id}
      initial={settings}
      canManage={can(actor, "admin.manage")}
      canEditTemplates={can(actor, "template.edit")}
      canInvite={canInvite}
      problemReportMailto={problemReportMailto}
    />
  );
}
