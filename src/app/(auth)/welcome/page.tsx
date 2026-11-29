import { redirect } from "next/navigation";
import { EntrySurface } from "../../../components/entry/entry-surface";
import { Welcome } from "../../../features/entry/welcome";
import { mailSignInPath, readMailReturnTo } from "../../../lib/mail-links";
import { getEntryContext } from "../../../server/entry-context";

export default async function WelcomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ actor, onboardedAt }, params] = await Promise.all([
    getEntryContext(),
    searchParams,
  ]);
  const returnTo = readMailReturnTo(params.returnTo);
  const destination = returnTo ?? "/";
  if (!actor) redirect(mailSignInPath(returnTo));
  if (onboardedAt) redirect(destination);
  return (
    <EntrySurface>
      <Welcome destination={destination} actorId={actor.id} />
    </EntrySurface>
  );
}
