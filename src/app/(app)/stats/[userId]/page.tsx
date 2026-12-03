import { renderPersonalStats } from "../stats-entry";

export default async function StatsPersonPage({
  params,
}: {
  params: Promise<{ userId: string }>;
}) {
  const { userId } = await params;
  return renderPersonalStats(userId);
}
