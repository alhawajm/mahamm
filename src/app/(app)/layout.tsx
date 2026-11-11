import type { ReactNode } from "react";
import { AppShell } from "../../components/shell/app-shell";
import { requireCompletedEntry } from "../../server/entry-context";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const { actor, shell } = await requireCompletedEntry();
  return (
    <AppShell
      user={{ nameEn: actor.nameEn, nameAr: actor.nameAr, role: actor.role }}
      inboxCount={shell.pendingInboxCount}
      pinnedProjects={shell.pinnedProjects}
    >
      {children}
    </AppShell>
  );
}
