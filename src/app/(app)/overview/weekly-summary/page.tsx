import { forbidden, notFound } from "next/navigation";
import { weeklySummaryWeekSchema } from "../../../../lib/weekly-summary";
import { can } from "../../../../server/auth/permissions";
import { requireCompletedEntry } from "../../../../server/entry-context";
import { WeeklySummaryScreen } from "./summary-screen";

export default async function WeeklySummaryPage({
  searchParams,
}: {
  searchParams: Promise<{ week?: string | string[] }>;
}) {
  const { actor } = await requireCompletedEntry();
  if (!can(actor, "overview.read")) forbidden();

  const week = weeklySummaryWeekSchema
    .optional()
    .safeParse((await searchParams).week);
  if (!week.success) notFound();
  return (
    <WeeklySummaryScreen actorId={actor.id} weekStart={week.data ?? null} />
  );
}
