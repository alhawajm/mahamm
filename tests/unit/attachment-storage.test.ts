import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { S3ServiceException } from "@aws-sdk/client-s3";
import { afterEach, expect, test, vi } from "vitest";
import { readAttachmentStorage } from "../../src/server/attachments/storage";

const sdk = vi.hoisted(() => ({ configure: vi.fn(), send: vi.fn() }));
vi.mock("@aws-sdk/client-s3", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@aws-sdk/client-s3")>()),
  S3Client: class {
    constructor(config: unknown) {
      sdk.configure(config);
    }
    send = sdk.send;
  },
}));

const settings = {
  STORAGE_ENDPOINT: "https://bucket.example.invalid",
  STORAGE_REGION: "fixture-region",
  STORAGE_ACCESS_KEY_ID: "synthetic-key",
  STORAGE_SECRET_ACCESS_KEY: "synthetic-secret",
  STORAGE_ATTACHMENT_BUCKET: "fixture-attachments",
  STORAGE_BACKUP_BUCKET: "fixture-backups",
};
const key = "mahamm/attachments/v1/ddf01302-ca54-4219-adf9-6eaf4d0d9e7a";
const bytes = Uint8Array.from([51, 7, 255, 0]);
let directory: string | undefined;

afterEach(async () => {
  vi.resetAllMocks();
  if (directory) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

test.each([
  {},
  { ...settings, STORAGE_ENDPOINT: "not-a-url" },
  { ...settings, STORAGE_ENDPOINT: "http://bucket.example.invalid" },
  { ...settings, STORAGE_ENDPOINT: "https://guest@bucket.example.invalid/" },
  { ...settings, STORAGE_ENDPOINT: "https://bucket.example.invalid/path" },
  {
    ...settings,
    STORAGE_ENDPOINT: "https://bucket.example.invalid/?key=value",
  },
  { ...settings, STORAGE_ENDPOINT: "https://bucket.example.invalid/#frag" },
  { ...settings, STORAGE_SECRET_ACCESS_KEY: undefined },
  { ...settings, STORAGE_ACCESS_KEY_ID: "" },
  { ...settings, STORAGE_REGION: undefined },
  { ...settings, STORAGE_ATTACHMENT_BUCKET: "" },
  { ...settings, STORAGE_ATTACHMENT_BUCKET: "path/to-bucket" },
  { ...settings, STORAGE_ATTACHMENT_BUCKET: settings.STORAGE_BACKUP_BUCKET },
])(
  "treats incomplete and unsafe storage configuration as unavailable %#",
  (env) => {
    expect(readAttachmentStorage(env)).toBeNull();
    expect(sdk.configure).not.toHaveBeenCalled();
  },
);

test("streams bytes through the dedicated bucket using bounded S3 operations", async () => {
  const body = new ReadableStream<Uint8Array>();
  sdk.send
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({
      Body: { transformToWebStream: () => body },
      ContentLength: bytes.byteLength,
    })
    .mockResolvedValueOnce({});
  const storage = readAttachmentStorage(settings)!;
  await storage.put(key, bytes, "application/octet-stream");
  expect(await storage.get(`${key}.thumb.jpg`)).toEqual({
    body,
    size: bytes.byteLength,
  });
  await storage.remove(key);

  expect(sdk.configure).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      endpoint: `${settings.STORAGE_ENDPOINT}/`,
      forcePathStyle: false,
      requestHandler: { connectionTimeout: 5_000, requestTimeout: 60_000 },
    }),
  );
  expect(
    sdk.send.mock.calls.map(([command, options]) => [
      command.constructor.name,
      command.input.Key,
      command.input.Bucket,
      options.abortSignal instanceof AbortSignal,
    ]),
  ).toEqual([
    ["PutObjectCommand", key, settings.STORAGE_ATTACHMENT_BUCKET, true],
    [
      "GetObjectCommand",
      `${key}.thumb.jpg`,
      settings.STORAGE_ATTACHMENT_BUCKET,
      true,
    ],
    ["DeleteObjectCommand", key, settings.STORAGE_ATTACHMENT_BUCKET, true],
  ]);
  expect(sdk.send.mock.calls[0][0].input).toMatchObject({
    Body: bytes,
    ContentLength: bytes.byteLength,
    ContentType: "application/octet-stream",
  });
});

test.each([
  "mahamm/postgres/v1/fixture.enc",
  `${key}.jpeg`,
  `${key}\n`,
  `${key}/../bad`,
  "attachment",
])(
  "rejects out-of-namespace keys before sending S3 requests %#",
  async (value) => {
    const storage = readAttachmentStorage(settings)!;
    await expect(storage.put(value, bytes, "image/jpeg")).rejects.toThrow(
      "Attachment storage is unavailable.",
    );
    await expect(storage.get(value)).rejects.toThrow(
      "Attachment storage is unavailable.",
    );
    await expect(storage.remove(value)).rejects.toThrow(
      "Attachment storage is unavailable.",
    );
    expect(sdk.send).not.toHaveBeenCalled();
  },
);

test("distinguishes missing files from broken configuration and hides SDK diagnostics", async () => {
  const notFound = (name: string) =>
    new S3ServiceException({
      name,
      $fault: "client",
      $metadata: { httpStatusCode: 404 },
      message: "synthetic-private-detail",
    });
  sdk.send.mockRejectedValueOnce(notFound("NoSuchKey"));
  sdk.send.mockRejectedValueOnce(notFound("NoSuchBucket"));
  sdk.send.mockResolvedValueOnce({ ContentLength: 4 });
  sdk.send.mockRejectedValue(new Error("synthetic-private-detail"));
  const storage = readAttachmentStorage(settings)!;
  await expect(storage.get(key)).resolves.toBeNull();
  for (const request of [
    () => storage.get(key),
    () => storage.get(key),
    () => storage.remove(key),
    () => storage.put(key, bytes, "application/octet-stream"),
  ])
    await expect(request()).rejects.toThrow(
      "Attachment storage is unavailable.",
    );
});

test("uses a disposable filesystem solely for explicitly configured development authentication fixtures", async () => {
  directory = await mkdtemp(join(tmpdir(), "mahamm-attachments-"));
  const env = {
    NODE_ENV: "development",
    AUTH_TEST_MODE: "1",
    AUTH_SECRET: "synthetic-fixture-secret",
    MAHAMM_TEST_ATTACHMENTS_DIR: directory,
  };
  for (const patch of [
    { NODE_ENV: "production" },
    { NODE_ENV: "test" },
    { AUTH_TEST_MODE: "0" },
    { AUTH_SECRET: undefined },
    { MAHAMM_TEST_ATTACHMENTS_DIR: "relative" },
    { MAHAMM_TEST_ATTACHMENTS_DIR: tmpdir() },
  ])
    expect(readAttachmentStorage({ ...env, ...patch })).toBeNull();

  const storage = readAttachmentStorage(env)!;
  await expect(storage.get(key)).resolves.toBeNull();
  await storage.put(key, bytes, "application/octet-stream");
  await expect(
    storage.put(key, bytes, "application/octet-stream"),
  ).rejects.toThrow("Attachment storage is unavailable.");
  const object = (await storage.get(key))!;
  expect(object.size).toBe(bytes.byteLength);
  expect(new Uint8Array(await new Response(object.body).arrayBuffer())).toEqual(
    bytes,
  );
  await storage.remove(key);
  await storage.remove(key);
  await expect(storage.get(key)).resolves.toBeNull();
  expect(sdk.send).not.toHaveBeenCalled();
});
