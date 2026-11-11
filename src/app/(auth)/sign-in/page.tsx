import { redirect } from "next/navigation";
import { EntrySurface } from "../../../components/entry/entry-surface";
import { SignIn } from "../../../features/entry/sign-in";
import { readAuthEnvironment } from "../../../server/auth/environment";
import { getEntryContext } from "../../../server/entry-context";

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor, onboardedAt } = await getEntryContext();
  if (actor) redirect(onboardedAt ? "/" : "/welcome");
  const environment = readAuthEnvironment(process.env);
  const params = await searchParams;
  const error =
    typeof params.error === "string"
      ? params.error === "AccessDenied" ||
        params.error === "OAuthAccountNotLinked"
        ? "denied"
        : "error"
      : null;
  return (
    <EntrySurface languageControl>
      <SignIn
        microsoftAvailable={environment.microsoft !== undefined}
        fixtureAvailable={environment.testMode}
        initialError={error}
      />
    </EntrySurface>
  );
}
