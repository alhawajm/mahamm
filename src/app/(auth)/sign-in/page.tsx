import { redirect } from "next/navigation";
import { EntrySurface } from "../../../components/entry/entry-surface";
import { SignIn } from "../../../features/entry/sign-in";
import {
  mailSignInPath,
  mailWelcomePath,
  readMailReturnTo,
} from "../../../lib/mail-links";
import { readAuthEnvironment } from "../../../server/auth/environment";
import { getEntryContext } from "../../../server/entry-context";

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ actor, onboardedAt }, params] = await Promise.all([
    getEntryContext(),
    searchParams,
  ]);
  const returnTo = readMailReturnTo(params.returnTo);
  if (actor)
    redirect(onboardedAt ? (returnTo ?? "/") : mailWelcomePath(returnTo));
  const environment = readAuthEnvironment(process.env);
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
        personalAvailable={environment.personal !== undefined}
        fixtureAvailable={environment.testMode}
        initialError={error}
        redirectTo={returnTo ? mailSignInPath(returnTo) : "/"}
        personalDestination={returnTo ?? "/"}
      />
    </EntrySurface>
  );
}
