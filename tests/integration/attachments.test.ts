import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
  vi,
} from "vitest";
import { attachmentByteLimit } from "../../src/lib/attachments";
import { fixedClock } from "../../src/lib/clock";
import type { AttachmentStorage } from "../../src/server/attachments/storage";
import {
  cleanupAttachmentObjects,
  deleteAttachment,
  listAttachments,
  prepareAttachmentUpload,
  readAttachmentAsset,
  uploadAttachment,
} from "../../src/server/services/attachments";
import { deleteTask, updateTask } from "../../src/server/services/tasks";
import {
  clock,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("attachment");
const { database, fixtureTask, activity } = fixtures;
const later = (minutes: number) =>
  fixedClock(new Date(instant.getTime() + minutes * 60_000));
const image = () =>
  readFile(new URL("../../public/icons/icon-192.png", import.meta.url));
let actors: TaskActors;
let stored: Map<string, { bytes: Uint8Array; mime: string }>;
let storage: ReturnType<typeof testStorage>;

function testStorage() {
  return {
    put: vi.fn<AttachmentStorage["put"]>(async (key, bytes, mime) => {
      stored.set(key, { bytes, mime });
    }),
    get: vi.fn<AttachmentStorage["get"]>(),
    remove: vi.fn<AttachmentStorage["remove"]>(async (key) => {
      stored.delete(key);
    }),
  };
}

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
  stored = new Map();
  storage = testStorage();
});
afterEach(async () => {
  await fixtures.cleanup();
  await database.attachmentUploadReceipt.deleteMany({
    where: { actorId: { startsWith: fixtures.prefix } },
  });
  const attemptedKeys = storage.put.mock.calls.map(([key]) =>
    key.replace(/\.thumb\.jpg$/u, ""),
  );
  await database.attachmentCleanup.deleteMany({
    where: { storageKey: { in: attemptedKeys } },
  });
});
afterAll(fixtures.dispose);

function upload(values: Partial<Parameters<typeof uploadAttachment>[3]> = {}) {
  return {
    fileName: "Venue notes · ملاحظات.txt",
    declaredMime: "text/plain",
    bytes: new TextEncoder().encode("Venue notes"),
    uploadId: randomUUID(),
    ...values,
  };
}

test("any viewer of an accepted task can add files, and only the uploader or a task editor can remove them", async () => {
  const task = await fixtureTask();
  await expect(
    prepareAttachmentUpload(database, actors.outsider, task.id),
  ).resolves.toBeUndefined();
  const first = await uploadAttachment(
    database,
    actors.outsider,
    task.id,
    upload(),
    storage,
    clock,
  );
  const second = await uploadAttachment(
    database,
    actors.outsider,
    task.id,
    upload({ fileName: "Second.txt" }),
    storage,
    clock,
  );
  expect(first.canRemove).toBe(true);
  await expect(
    listAttachments(database, actors.reviewer, task.id),
  ).resolves.toEqual({
    canAdd: true,
    files: expect.arrayContaining([
      { ...first, canRemove: false },
      { ...second, canRemove: false },
    ]),
  });
  await expect(
    listAttachments(database, actors.requester, task.id),
  ).resolves.toEqual({
    canAdd: true,
    files: expect.arrayContaining([first, second]),
  });
  await expect(
    deleteAttachment(database, actors.reviewer, task.id, first.id, clock),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  await deleteAttachment(database, actors.outsider, task.id, first.id, clock);
  await deleteAttachment(database, actors.manager, task.id, second.id, clock);
  await expect(
    listAttachments(database, actors.outsider, task.id),
  ).resolves.toEqual({ canAdd: true, files: [] });
  const changes = await activity(task.id);
  expect(changes.map(({ data }) => data)).toEqual(
    Array.from({ length: 4 }, () => ({ fields: ["attachments"] })),
  );
});

test("streams authorize the task and requested file freshly, including after shared work becomes private", async () => {
  const task = await fixtureTask({
    creatorId: actors.owner.id,
    requesterId: actors.owner.id,
  });
  const other = await fixtureTask();
  const file = await uploadAttachment(
    database,
    actors.outsider,
    task.id,
    upload({
      fileName: "Image.png",
      declaredMime: "image/png",
      bytes: await image(),
    }),
    storage,
    clock,
  );
  expect(file.hasThumbnail).toBe(true);
  const original = await readAttachmentAsset(
    database,
    actors.outsider,
    task.id,
    file.id,
    "original",
  );
  const preview = await readAttachmentAsset(
    database,
    actors.outsider,
    task.id,
    file.id,
    "thumbnail",
  );
  expect(original).toMatchObject({
    mime: "application/octet-stream",
    size: file.size,
  });
  expect(preview).toMatchObject({
    storageKey: `${original.storageKey}.thumb.jpg`,
    mime: "image/jpeg",
  });
  expect(
    Array.from(stored.get(preview.storageKey)?.bytes.slice(0, 3) ?? []),
  ).toEqual([255, 216, 255]);
  await expect(
    readAttachmentAsset(
      database,
      actors.outsider,
      other.id,
      file.id,
      "original",
    ),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  await updateTask(database, actors.owner, task.id, { isPrivate: true }, clock);
  for (const viewer of [actors.outsider, actors.manager, actors.admin]) {
    await expect(
      listAttachments(database, viewer, task.id),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      prepareAttachmentUpload(database, viewer, task.id),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      readAttachmentAsset(database, viewer, task.id, file.id, "original"),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      readAttachmentAsset(database, viewer, task.id, file.id, "thumbnail"),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      deleteAttachment(database, viewer, task.id, file.id, clock),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  }
  await expect(
    readAttachmentAsset(database, actors.owner, task.id, file.id, "thumbnail"),
  ).resolves.toEqual(preview);
  await deleteAttachment(database, actors.owner, task.id, file.id, clock);
});

test("rejects a pending request, a revoked account and an oversized file before storing anything", async () => {
  const pending = await fixtureTask({ acceptance: "PENDING" });
  const task = await fixtureTask();
  await expect(
    uploadAttachment(
      database,
      actors.owner,
      pending.id,
      upload(),
      storage,
      clock,
    ),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  await database.user.update({
    where: { id: actors.outsider.id },
    data: { active: false },
  });
  await expect(
    prepareAttachmentUpload(database, actors.outsider, task.id),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(
    uploadAttachment(
      database,
      actors.owner,
      task.id,
      upload({ bytes: new Uint8Array(attachmentByteLimit + 1) }),
      storage,
      clock,
    ),
  ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  expect(storage.put).not.toHaveBeenCalled();
});

test("identical upload retries do not duplicate a file or bring back a removed file", async () => {
  const task = await fixtureTask();
  const data = upload();
  const file = await uploadAttachment(
    database,
    actors.owner,
    task.id,
    data,
    storage,
    clock,
  );
  await expect(
    uploadAttachment(database, actors.owner, task.id, data, storage, clock),
  ).resolves.toEqual(file);
  await expect(
    uploadAttachment(
      database,
      actors.owner,
      task.id,
      { ...data, bytes: new Uint8Array([1]) },
      storage,
      clock,
    ),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  expect(storage.put).toHaveBeenCalledTimes(1);
  await deleteAttachment(database, actors.owner, task.id, file.id, clock);
  await expect(
    uploadAttachment(database, actors.owner, task.id, data, storage, clock),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  expect(storage.put).toHaveBeenCalledTimes(1);
});

test("concurrent retries publish one file and the unused attempt is reclaimed", async () => {
  const task = await fixtureTask();
  const uploadsArrived = Promise.withResolvers<void>();
  const put = storage.put.getMockImplementation()!;
  storage.put.mockImplementation(async (...args) => {
    await put(...args);
    if (stored.size === 2) uploadsArrived.resolve();
    await uploadsArrived.promise;
  });
  const data = upload();
  const [first, second] = await Promise.all([
    uploadAttachment(database, actors.owner, task.id, data, storage, clock),
    uploadAttachment(database, actors.owner, task.id, data, storage, clock),
  ]);
  expect(first).toEqual(second);
  expect(stored.size).toBe(2);
  const published = await readAttachmentAsset(
    database,
    actors.owner,
    task.id,
    first.id,
    "original",
  );
  await expect(
    cleanupAttachmentObjects(database, storage, clock),
  ).resolves.toEqual({ removed: 0, failed: 0 });
  await expect(
    cleanupAttachmentObjects(database, storage, later(11)),
  ).resolves.toEqual({ removed: 1, failed: 0 });
  expect([...stored.keys()]).toEqual([published.storageKey]);
});

test("permission is rechecked after storage accepts the upload", async () => {
  const task = await fixtureTask({
    creatorId: actors.owner.id,
    requesterId: actors.owner.id,
  });
  const putArrived = Promise.withResolvers<void>();
  const putRelease = Promise.withResolvers<void>();
  const put = storage.put.getMockImplementation()!;
  storage.put.mockImplementation(async (...args) => {
    await put(...args);
    putArrived.resolve();
    await putRelease.promise;
  });
  const pending = uploadAttachment(
    database,
    actors.outsider,
    task.id,
    upload(),
    storage,
    clock,
  );
  try {
    await putArrived.promise;
    await updateTask(
      database,
      actors.owner,
      task.id,
      { isPrivate: true },
      clock,
    );
  } finally {
    putRelease.resolve();
  }
  await expect(pending).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(
    listAttachments(database, actors.owner, task.id),
  ).resolves.toEqual({ canAdd: true, files: [] });
  await expect(
    cleanupAttachmentObjects(database, storage, later(11)),
  ).resolves.toEqual({ removed: 1, failed: 0 });
  expect(stored.size).toBe(0);
});

test("cleanup can reclaim an expired staging key before a delayed upload tries to publish it", async () => {
  const task = await fixtureTask();
  const putArrived = Promise.withResolvers<void>();
  const putRelease = Promise.withResolvers<void>();
  const put = storage.put.getMockImplementation()!;
  storage.put.mockImplementation(async (...args) => {
    await put(...args);
    putArrived.resolve();
    await putRelease.promise;
  });
  const data = upload();
  let requestClock = clock;
  const pending = uploadAttachment(
    database,
    actors.owner,
    task.id,
    data,
    storage,
    { now: () => requestClock.now() },
  );
  try {
    await putArrived.promise;
    requestClock = later(11);
    await expect(
      cleanupAttachmentObjects(database, storage, requestClock),
    ).resolves.toEqual({ removed: 1, failed: 0 });
  } finally {
    putRelease.resolve();
  }
  await expect(pending).rejects.toMatchObject({ code: "UNAVAILABLE" });
  expect(stored.size).toBe(0);
  await expect(
    listAttachments(database, actors.owner, task.id),
  ).resolves.toMatchObject({ files: [] });
  await expect(
    database.attachmentUploadReceipt.count({ where: { taskId: task.id } }),
  ).resolves.toBe(0);
});

test("a delayed upload never starts storage after its reservation window closes", async () => {
  const task = await fixtureTask();
  await expect(
    uploadAttachment(database, actors.owner, task.id, upload(), storage, {
      now: vi
        .fn()
        .mockReturnValueOnce(instant)
        .mockReturnValue(later(10).now()),
    }),
  ).rejects.toMatchObject({ code: "UNAVAILABLE" });
  expect(storage.put).not.toHaveBeenCalled();
  await expect(
    cleanupAttachmentObjects(database, storage, later(10)),
  ).resolves.toEqual({ removed: 1, failed: 0 });
});

test("task cascade queues both asset variants and cleanup safely retries a partial failure", async () => {
  const task = await fixtureTask({ createdAt: instant });
  const file = await uploadAttachment(
    database,
    actors.owner,
    task.id,
    upload({ bytes: await image(), declaredMime: "image/png" }),
    storage,
    clock,
  );
  const { storageKey } = await readAttachmentAsset(
    database,
    actors.owner,
    task.id,
    file.id,
    "original",
  );
  await deleteTask(database, actors.creator, task.id, clock);
  await expect(
    readAttachmentAsset(database, actors.owner, task.id, file.id, "original"),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  expect(stored.size).toBe(2);
  storage.remove.mockRejectedValueOnce(
    new Error("fixture object store temporarily unavailable"),
  );
  await expect(
    cleanupAttachmentObjects(database, storage, clock),
  ).resolves.toEqual({ removed: 0, failed: 1 });
  await expect(
    database.attachmentCleanup.count({ where: { storageKey } }),
  ).resolves.toBe(1);
  await expect(
    cleanupAttachmentObjects(database, storage, clock),
  ).resolves.toEqual({ removed: 0, failed: 0 });
  await expect(
    cleanupAttachmentObjects(database, storage, later(5)),
  ).resolves.toEqual({ removed: 1, failed: 0 });
  await expect(
    cleanupAttachmentObjects(database, storage, later(5)),
  ).resolves.toEqual({ removed: 0, failed: 0 });
  expect(stored.size).toBe(0);
});
