import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import {
  attachmentByteLimit,
  attachmentUploadMetadataSchema,
} from "../../src/lib/attachments";
import {
  attachmentDisposition,
  checkAttachmentTicket,
  issueAttachmentTicket,
} from "../../src/server/attachments/ticket";
import { readAttachmentBytes } from "../../src/server/http/attachment-body";

const url = "https://mahamm.example/api/tasks/task/attachments";

test("preserves bilingual filenames without letting the name become a path or override direction", () => {
  const uploadId = randomUUID();
  expect(
    attachmentUploadMetadataSchema.parse({
      fileName: "خطّة Cafe\u0301.pdf",
      uploadId,
    }),
  ).toEqual({
    fileName: "خطّة Café.pdf",
    declaredMime: "application/octet-stream",
    uploadId,
  });
  for (const fileName of [
    "../private.pdf",
    "a\\b.jpg",
    "a\r\n.txt",
    "notes\u202egnp.exe",
    "..",
    "\ud800",
  ])
    expect(
      attachmentUploadMetadataSchema.safeParse({ fileName, uploadId }).success,
    ).toBe(false);
  for (const mime of [
    "text/plain\r\nlocation: /",
    "text",
    "text/plain; charset=utf-8",
  ])
    expect(
      attachmentUploadMetadataSchema.safeParse({
        fileName: "file.txt",
        uploadId,
        declaredMime: mime,
      }).success,
    ).toBe(false);
});

test("serves filenames with a safe fallback and a UTF-8 name for the download", () => {
  expect(attachmentDisposition('موجز "A".pdf')).toEqual(
    "attachment; filename=\"____ _A_.pdf\"; filename*=UTF-8''%D9%85%D9%88%D8%AC%D8%B2%20%22A%22.pdf",
  );
});

test("signs one asset for one actor and permits it only before expiry", () => {
  const key = "disposable signing secret for attachments";
  const audience = {
    actorId: "one",
    taskId: "task",
    attachmentId: "file",
    asset: "download",
  } as const;
  const now = new Date("2026-10-28T07:00:00.000Z");
  const ticket = issueAttachmentTicket(key, audience, now);
  expect(checkAttachmentTicket(key, audience, ticket, now)).toBe(true);
  expect(
    checkAttachmentTicket(
      key,
      audience,
      ticket,
      new Date(now.getTime() + 60_000),
    ),
  ).toBe(false);
  expect(
    checkAttachmentTicket(key, audience, ticket, new Date(now.getTime() - 1)),
  ).toBe(false);
  for (const changed of [
    { ...audience, actorId: "other" },
    { ...audience, taskId: "different" },
    { ...audience, attachmentId: "second" },
    { ...audience, asset: "thumbnail" as const },
  ])
    expect(checkAttachmentTicket(key, changed, ticket, now)).toBe(false);
  expect(checkAttachmentTicket(key, audience, `${ticket}a`, now)).toBe(false);
  expect(checkAttachmentTicket(`${key} other`, audience, ticket, now)).toBe(
    false,
  );
});

test("accepts a file at the limit and an empty file", async () => {
  const accepted = new Request(url, {
    method: "POST",
    body: new Uint8Array(attachmentByteLimit),
  });
  expect((await readAttachmentBytes(accepted)).byteLength).toBe(
    attachmentByteLimit,
  );
  const empty = new Request(url, {
    method: "POST",
    headers: { "Content-Length": "0" },
  });
  expect(await readAttachmentBytes(empty)).toEqual(Buffer.alloc(0));
});

test("enforces the limit on both declared and actual bytes", async () => {
  const overDeclared = new Request(url, {
    method: "POST",
    headers: { "Content-Length": String(attachmentByteLimit + 1) },
    body: "one byte was already too far",
  });
  await expect(readAttachmentBytes(overDeclared)).rejects.toMatchObject({
    status: 413,
  });
  const overActual = new Request(url, {
    method: "POST",
    body: new Uint8Array(attachmentByteLimit + 1),
  });
  await expect(readAttachmentBytes(overActual)).rejects.toMatchObject({
    status: 413,
  });
  const wrongLength = new Request(url, {
    method: "POST",
    headers: { "Content-Length": "8" },
    body: "short",
  });
  await expect(readAttachmentBytes(wrongLength)).rejects.toMatchObject({
    code: "INVALID_INPUT",
  });
});
