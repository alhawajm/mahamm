import type { Metadata } from "next";
import { EntrySurface } from "../../../components/entry/entry-surface";
import { PersonalInvitation } from "../../../features/entry/personal-access";
import { readAuthEnvironment } from "../../../server/auth/environment";
import { getEntryContext } from "../../../server/entry-context";

export const metadata: Metadata = {
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default async function InvitePage() {
  const { actor } = await getEntryContext();
  const enabled = readAuthEnvironment(process.env).personal !== undefined;
  return (
    <EntrySurface languageControl={!actor}>
      <PersonalInvitation
        access={actor ? "signedIn" : enabled ? "available" : "unavailable"}
      />
    </EntrySurface>
  );
}
