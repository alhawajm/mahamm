import type { ReactNode } from "react";
import { headers } from "next/headers";
import { AppShell } from "../../components/shell/app-shell";
import { AppDataProvider } from "../../components/app-data-provider";
import { phoneCaptureStartup } from "../../features/capture/phone-startup";
import { requireCompletedEntry } from "../../server/entry-context";

export default async function AppLayout({
  children,
  taskDetail,
}: {
  children: ReactNode;
  taskDetail: ReactNode;
}) {
  const { actor, shell } = await requireCompletedEntry();
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <>
      {nonce && (
        <script
          id="phone-capture-startup"
          nonce={nonce}
          dangerouslySetInnerHTML={{ __html: phoneCaptureStartup }}
        />
      )}
      <AppDataProvider actorId={actor.id} key={`${actor.id}:${actor.role}`}>
        <AppShell
          actorId={actor.id}
          user={{
            nameEn: actor.nameEn,
            nameAr: actor.nameAr,
            role: actor.role,
          }}
          inboxCount={shell.pendingInboxCount}
          pinnedProjects={shell.pinnedProjects}
        >
          {children}
          {taskDetail}
        </AppShell>
      </AppDataProvider>
    </>
  );
}
