import { createHash } from "node:crypto";
import type { Prisma } from "../../generated/prisma/client";
import {
  adminThresholdDefaults,
  adminThresholdSettingKeys,
  adminThresholdValuesSchema,
  adminThresholdsUpdateSchema,
  undoFitsDeletionWindow,
  type AdminThresholdField,
  type AdminThresholds,
} from "../../lib/admin-thresholds";
import type { Clock } from "../../lib/clock";
import type { Actor } from "../auth/permissions";
import { adminTransaction } from "./admin-settings";
import { TaskError, taskInstant, type TaskDatabase } from "./task-transaction";

const fields = Object.keys(adminThresholdSettingKeys) as AdminThresholdField[];

async function readThresholds(transaction: Prisma.TransactionClient) {
  const rows = await transaction.setting.findMany({
    where: { key: { in: Object.values(adminThresholdSettingKeys) } },
    select: { key: true, value: true },
    orderBy: { key: "asc" },
  });
  const stored = new Map(rows.map(({ key, value }) => [key, value]));
  const invalid = new Set<AdminThresholdField>();
  const values = adminThresholdValuesSchema.parse(
    Object.fromEntries(
      fields.map((field) => {
        const key = adminThresholdSettingKeys[field];
        if (!stored.has(key)) return [field, adminThresholdDefaults[field]];
        const parsed = adminThresholdValuesSchema.shape[field].safeParse(
          stored.get(key),
        );
        if (parsed.success) return [field, parsed.data];
        invalid.add(field);
        return [field, adminThresholdDefaults[field]];
      }),
    ),
  );
  const snapshot: AdminThresholds = {
    values,
    revision: createHash("sha256").update(JSON.stringify(rows)).digest("hex"),
    needsRepair: invalid.size > 0,
  };
  return { snapshot, invalid };
}

export function getAdminThresholds(
  database: TaskDatabase,
  actor: Pick<Actor, "id"> | null,
) {
  return adminTransaction(
    database,
    actor,
    async (transaction) => (await readThresholds(transaction)).snapshot,
  );
}

export function saveAdminThresholds(
  database: TaskDatabase,
  actor: Pick<Actor, "id"> | null,
  input: unknown,
  clock: Clock,
) {
  return adminTransaction(database, actor, async (transaction, current) => {
    const parsed = adminThresholdsUpdateSchema.safeParse(input);
    if (!parsed.success) throw new TaskError("INVALID_INPUT");
    const { snapshot, invalid } = await readThresholds(transaction);
    const { revision, values } = parsed.data;
    if (revision !== snapshot.revision) throw new TaskError("CONFLICT");

    const changes = fields.filter(
      (field) => invalid.has(field) || values[field] !== snapshot.values[field],
    );
    if (!changes.length) return snapshot;
    if (
      (changes.includes("undoSeconds") || changes.includes("deleteMinutes")) &&
      !undoFitsDeletionWindow(values)
    )
      throw new TaskError("INVALID_INPUT");

    for (const field of changes) {
      const key = adminThresholdSettingKeys[field];
      const value = values[field];
      await transaction.setting.upsert({
        where: { key },
        create: { key, value },
        update: { value },
      });
    }
    await transaction.activity.create({
      data: {
        type: "RULE_THRESHOLDS_UPDATED",
        actorId: current.id,
        createdAt: taskInstant(clock),
        data: {
          keys: changes.map((field) => adminThresholdSettingKeys[field]),
        },
      },
      select: { id: true },
    });
    return (await readThresholds(transaction)).snapshot;
  });
}
