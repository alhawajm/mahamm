import { can, type Actor } from "../auth/permissions";
import { renderTestEmail } from "../notify/email-templates";
import type { MailRuntime } from "../notify/mail-runtime";
import {
  taskActor,
  TaskError,
  taskTransaction,
  type TaskDatabase,
} from "./task-transaction";

export async function sendOwnTestEmail(
  database: TaskDatabase,
  actor: Actor | null,
  expectedActorId: string,
  delivery: () => MailRuntime | null,
) {
  const account = await taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    if (current.id !== expectedActorId || !can(current, "admin.manage"))
      throw new TaskError("FORBIDDEN");
    const account = await transaction.user.findUnique({
      where: { id: current.id },
      select: { email: true, locale: true, onboardedAt: true },
    });
    if (!account?.onboardedAt) throw new TaskError("FORBIDDEN");
    return account;
  });
  const runtime = delivery();
  if (!runtime) throw new TaskError("UNAVAILABLE");
  const message = renderTestEmail({
    locale: account.locale,
    appOrigin: runtime.appOrigin,
  });
  try {
    return await runtime.mailer.send({ to: account.email, ...message });
  } catch {
    return { status: "unknown" as const, code: "ACCEPTANCE_UNKNOWN" as const };
  }
}
