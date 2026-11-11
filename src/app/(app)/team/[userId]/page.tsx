import { notFound } from "next/navigation";
import { requireCompletedEntry } from "../../../../server/entry-context";

export default async function PersonPage() {
  await requireCompletedEntry();
  notFound();
}
