import { headers } from "next/headers";
import type { ReactNode } from "react";
import { AppShell } from "../../components/shell/app-shell";
import { AppDataProvider } from "../../components/app-data-provider";
import { calendarWeekday, todayInBusinessTz } from "../../lib/time";
import { requireCompletedEntry } from "../../server/entry-context";
import { requestClock } from "../../server/request-clock";

export default async function AppLayout({
  children,
  taskDetail,
}: {
  children: ReactNode;
  taskDetail: ReactNode;
}) {
  const { actor, shell } = await requireCompletedEntry();
  const today = todayInBusinessTz(requestClock(await headers()).now());
  return (
    <AppDataProvider actorId={actor.id} key={`${actor.id}:${actor.role}`}>
      <AppShell
        actorId={actor.id}
        user={{ nameEn: actor.nameEn, nameAr: actor.nameAr, role: actor.role }}
        inboxCount={shell.pendingInboxCount}
        pinnedProjects={shell.pinnedProjects}
        reviewToday={calendarWeekday(today) === 0}
      >
        {children}
        {taskDetail}
      </AppShell>
    </AppDataProvider>
  );
}
