import { RoutePlaceholder } from "../../../components/shell/route-placeholder";
import { requireCompletedEntry } from "../../../server/entry-context";

export default async function MyDayPage() {
  await requireCompletedEntry();
  return <RoutePlaceholder page="myDay" />;
}
