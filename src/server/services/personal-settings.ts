import type { Prisma } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import {
  personalSettingsPatchSchema,
  personalSettingsSchema,
  type PersonalSettings,
} from "../../lib/personal-settings";
import { can, type Actor } from "../auth/permissions";
import {
  TaskError,
  taskInstant,
  taskTransaction,
  type TaskDatabase,
} from "./task-transaction";

const settingsSelect = {
  nameEn: true,
  nameAr: true,
  department: { select: { nameEn: true, nameAr: true } },
  digestEnabled: true,
  digestTime: true,
  quietStart: true,
  quietEnd: true,
} satisfies Prisma.UserSelect;

type SettingsRow = Prisma.UserGetPayload<{ select: typeof settingsSelect }>;

function toSettings({
  nameEn,
  nameAr,
  department,
  digestEnabled,
  digestTime,
  quietStart,
  quietEnd,
}: SettingsRow): PersonalSettings {
  return personalSettingsSchema.parse({
    profile: { nameEn, nameAr, department },
    digestEnabled,
    digestTime,
    quietStart,
    quietEnd,
  });
}

async function ownSettingsRow(
  transaction: Prisma.TransactionClient,
  actor: Actor | null | undefined,
) {
  if (!actor) throw new TaskError("UNAUTHENTICATED");
  const target = { userId: actor.id };
  if (!can(actor, "preferences.update", target))
    throw new TaskError("FORBIDDEN");
  const current = await transaction.user.findUnique({
    where: { id: actor.id },
    select: { ...settingsSelect, id: true, role: true, active: true },
  });
  if (!current || !can(current, "preferences.update", target))
    throw new TaskError("FORBIDDEN");
  return current;
}

export async function getOwnPersonalSettings(
  database: TaskDatabase,
  actor: Actor | null | undefined,
): Promise<PersonalSettings> {
  return taskTransaction(database, async (transaction) =>
    toSettings(await ownSettingsRow(transaction, actor)),
  );
}

export async function updateOwnPersonalSettings(
  database: TaskDatabase,
  actor: Actor | null | undefined,
  input: unknown,
  clock: Clock,
): Promise<PersonalSettings> {
  const patch = personalSettingsPatchSchema.safeParse(input);
  if (!patch.success) throw new TaskError("INVALID_INPUT");
  const updatedAt = taskInstant(clock);
  return taskTransaction(database, async (transaction) => {
    const current = await ownSettingsRow(transaction, actor);
    const updated = await transaction.user.update({
      where: { id: current.id, active: true },
      data: { ...patch.data, updatedAt },
      select: settingsSelect,
    });
    return toSettings(updated);
  });
}
