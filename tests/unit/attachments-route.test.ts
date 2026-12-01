import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GET as getAsset } from "../../src/app/api/tasks/[taskId]/attachments/[attachmentId]/[asset]/route";
import { GET as listFiles } from "../../src/app/api/tasks/[taskId]/attachments/route";
import { attachmentActorHeader } from "../../src/lib/attachments";
import { TaskError } from "../../src/server/services/task-transaction";

const mocks = vi.hoisted(() => ({
  actor: vi.fn(),
  readAsset: vi.fn(),
  list: vi.fn(),
  storage: vi.fn(),
  get: vi.fn(),
}));
vi.mock("../../src/server/auth/auth", () => ({ getActor: mocks.actor }));
vi.mock("../../src/server/attachments/storage", () => ({
  readAttachmentStorage: mocks.storage,
}));
vi.mock("../../src/server/db", () => ({ db: {} }));
vi.mock("../../src/server/services/attachments", () => ({
  readAttachmentAsset: mocks.readAsset,
  listAttachments: mocks.list,
}));

const origin = "https://mahamm.example";
const assetUrl = `${origin}/api/tasks/task-a/attachments/file-a/download`;
const asset = { taskId: "task-a", attachmentId: "file-a", asset: "download" };
const metadata = {
  storageKey: "fixture-key",
  fileName: "ملف.pdf",
  size: 3,
  mime: "application/octet-stream",
};
const file = {
  id: "file-a",
  fileName: "ملف.pdf",
  mime: "application/pdf",
  size: 3,
  canRemove: true,
  hasThumbnail: false,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("AUTH_SECRET", "disposable fixture key for attachment URLs");
  vi.stubEnv("AUTH_PERSONAL_INVITES", "0");
  vi.stubEnv("AUTH_MICROSOFT_ENTRA_ID_ID", "");
  vi.stubEnv("AUTH_MICROSOFT_ENTRA_ID_SECRET", "");
  vi.stubEnv("AUTH_MICROSOFT_ENTRA_ID_ISSUER", "");
  mocks.actor.mockResolvedValue({ id: "alice" });
  mocks.readAsset.mockResolvedValue(metadata);
  mocks.storage.mockReturnValue({ get: mocks.get });
});

afterEach(() => vi.unstubAllEnvs());

async function signedDownload() {
  const response = await getAsset(new Request(assetUrl), {
    params: Promise.resolve(asset),
  });
  expect(response.status).toBe(307);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const location = response.headers.get("location");
  if (!location?.startsWith("/api/tasks/"))
    throw new Error("Expected a same-origin asset URL.");
  return new URL(location, origin);
}

test("an issued URL cannot be opened under a different account", async () => {
  const url = await signedDownload();
  mocks.actor.mockResolvedValue({ id: "other" });
  const response = await getAsset(new Request(url), {
    params: Promise.resolve(asset),
  });
  expect(response.status).toBe(404);
  expect(mocks.get).not.toHaveBeenCalled();
});

test("checks permission again when the upstream stream becomes available", async () => {
  const url = await signedDownload();
  const canceled = vi.fn();
  mocks.get.mockImplementation(async () => {
    mocks.readAsset.mockRejectedValue(new TaskError("NOT_FOUND"));
    return {
      size: 3,
      body: new ReadableStream<Uint8Array>({ cancel: canceled }),
    };
  });
  const response = await getAsset(new Request(url), {
    params: Promise.resolve(asset),
  });
  expect(response.status).toBe(404);
  expect(canceled).toHaveBeenCalledOnce();
});

test("authorizes lists and reports unavailable storage for previously saved files", async () => {
  mocks.storage.mockReturnValue(null);
  mocks.list.mockResolvedValue({ canAdd: true, files: [file] });
  const url = `${origin}/api/tasks/task-a/attachments`;
  const context = { params: Promise.resolve({ taskId: "task-a" }) };
  const mismatched = await listFiles(
    new Request(url, { headers: { [attachmentActorHeader]: "other" } }),
    context,
  );
  expect(mismatched.status).toBe(403);
  expect(mocks.list).not.toHaveBeenCalled();
  const response = await listFiles(new Request(url), context);
  expect(response.status).toBe(503);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.text()).not.toContain(file.fileName);
});
