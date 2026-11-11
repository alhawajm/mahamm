import { notFound } from "next/navigation";
import { requireCompletedEntry } from "../../../../server/entry-context";

export default async function TaskPage() {
  await requireCompletedEntry();
  notFound();
}
