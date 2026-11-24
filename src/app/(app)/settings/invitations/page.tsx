import { headers } from "next/headers";
import { forbidden, notFound, redirect } from "next/navigation";
import { PersonalInvitationsScreen } from "../../../../features/settings/personal-invitations-screen";
import { readAuthEnvironment } from "../../../../server/auth/environment";
import { requireCompletedEntry } from "../../../../server/entry-context";
import { requestClock } from "../../../../server/request-clock";
import {
  canIssuePersonalInvitations,
  getOwnPersonalInvitations,
} from "../../../../server/services/personal-invitations";
import { TaskError } from "../../../../server/services/task-transaction";

export default async function PersonalInvitationsPage() {
  if (!readAuthEnvironment(process.env).personal) notFound();
  const { actor } = await requireCompletedEntry();
  const { db } = await import("../../../../server/db");
  if (!(await canIssuePersonalInvitations(db, actor))) forbidden();

  const initial = await getOwnPersonalInvitations(
    db,
    actor,
    requestClock(await headers()),
  ).catch((error) => {
    if (error instanceof TaskError && error.code === "UNAUTHENTICATED")
      redirect("/sign-in");
    if (error instanceof TaskError && error.code === "FORBIDDEN") forbidden();
    throw error;
  });

  return (
    <PersonalInvitationsScreen
      key={actor.id}
      actorId={actor.id}
      initial={initial}
    />
  );
}
