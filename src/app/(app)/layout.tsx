import type { ReactNode } from "react";
import { AppShell } from "../../components/shell/app-shell";
import { AppDataProvider } from "../../components/app-data-provider";
import { requireCompletedEntry } from "../../server/entry-context";

export default async function AppLayout({
  children,
  taskDetail,
}: {
  children: ReactNode;
  taskDetail: ReactNode;
}) {
  const { actor, shell } = await requireCompletedEntry();
  return (
    <AppDataProvider actorId={actor.id} key={`${actor.id}:${actor.role}`}>
      <AppShell
        actorId={actor.id}
        user={{ nameEn: actor.nameEn, nameAr: actor.nameAr, role: actor.role }}
        inboxCount={shell.pendingInboxCount}
        pinnedProjects={shell.pinnedProjects}
      >
        {children}
        {taskDetail}
      </AppShell>
    </AppDataProvider>
  );
}
