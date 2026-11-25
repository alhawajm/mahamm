import { MyTasksView } from "../../../features/my-tasks/my-tasks-view";
import { requireCompletedEntry } from "../../../server/entry-context";

export default async function MyTasksPage() {
  const { actor } = await requireCompletedEntry();
  return <MyTasksView actorId={actor.id} />;
}
