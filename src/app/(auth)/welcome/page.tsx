import { redirect } from "next/navigation";
import { EntrySurface } from "../../../components/entry/entry-surface";
import { Welcome } from "../../../features/entry/welcome";
import { getEntryContext } from "../../../server/entry-context";

export default async function WelcomePage() {
  const { actor, onboardedAt } = await getEntryContext();
  if (!actor) redirect("/sign-in");
  if (onboardedAt) redirect("/");
  return (
    <EntrySurface>
      <Welcome />
    </EntrySurface>
  );
}
