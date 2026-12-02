import { forbidden } from "next/navigation";
import { can } from "../../../server/auth/permissions";
import { requireCompletedEntry } from "../../../server/entry-context";
import { OverviewAttentionScreen } from "./attention-screen";

export default async function OverviewPage() {
  const { actor } = await requireCompletedEntry();
  if (!can(actor, "overview.read")) forbidden();
  return <OverviewAttentionScreen actorId={actor.id} />;
}
