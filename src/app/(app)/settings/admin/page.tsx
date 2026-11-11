import { forbidden } from "next/navigation";
import { RoutePlaceholder } from "../../../../components/shell/route-placeholder";
import { can } from "../../../../server/auth/permissions";
import { requireCompletedEntry } from "../../../../server/entry-context";

export default async function AdminPage() {
  const { actor } = await requireCompletedEntry();
  if (!can(actor, "admin.manage")) forbidden();
  return <RoutePlaceholder page="admin" />;
}
