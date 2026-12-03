import { MyRequestsView } from "../../../features/my-requests/my-requests-view";
import { requireCompletedEntry } from "../../../server/entry-context";

export default async function MyRequestsPage() {
  const { actor } = await requireCompletedEntry();
  return <MyRequestsView actorId={actor.id} />;
}
