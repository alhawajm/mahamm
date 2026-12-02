import { expect, test } from "vitest";
import { SEED_SETTINGS } from "../../prisma/seed-data";
import {
  adminThresholdDefaults,
  adminThresholdSettingKeys,
  adminThresholdValuesSchema,
  undoFitsDeletionWindow,
} from "../../src/lib/admin-thresholds";

test("admin rule defaults match the shipped baseline, with only live workspace controls", () => {
  const byKey = new Map(SEED_SETTINGS.map(({ key, value }) => [key, value]));
  expect(adminThresholdValuesSchema.parse(adminThresholdDefaults)).toEqual(
    Object.fromEntries(
      Object.entries(adminThresholdSettingKeys).map(([field, key]) => [
        field,
        byKey.get(key),
      ]),
    ),
  );
  expect(Object.values(adminThresholdSettingKeys)).not.toContain("digest.time");
  expect(Object.values(adminThresholdSettingKeys)).not.toContain(
    "summary.autoSendAt",
  );
  expect(Object.values(adminThresholdSettingKeys)).not.toContain(
    "workload.softLimit",
  );
});

test("matches active reader bounds and allows disabling Undo and hard deletion", () => {
  const values = {
    ...adminThresholdDefaults,
    quietStart: "07:00",
    quietEnd: "07:00",
    wipLimit: 0,
    undoSeconds: 0,
    deleteMinutes: 0,
  };
  expect(adminThresholdValuesSchema.parse(values)).toEqual(values);
  expect(
    adminThresholdValuesSchema.safeParse({ ...values, deleteMinutes: 0.5 })
      .success,
  ).toBe(true);
  expect(undoFitsDeletionWindow(values)).toBe(true);
  expect(undoFitsDeletionWindow({ undoSeconds: 31, deleteMinutes: 0.5 })).toBe(
    false,
  );
  for (const invalid of [
    { inboxReceiver: -1 },
    { wipLimit: Number.MAX_SAFE_INTEGER + 1 },
    { review: 0.5 },
    { quietStart: "24:00" },
    { planHideAt: "7:30" },
    { undoSeconds: 2_147_484 },
    { deleteMinutes: Number.MAX_SAFE_INTEGER },
  ]) {
    expect(
      adminThresholdValuesSchema.safeParse({ ...values, ...invalid }).success,
    ).toBe(false);
  }
});
