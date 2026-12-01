import { realpathSync, statSync } from "node:fs";
import { open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from "@aws-sdk/client-s3";
import { readAuthEnvironment } from "../auth/environment";

export interface AttachmentStorage {
  put(key: string, bytes: Uint8Array, mime: string): Promise<void>;
  get(key: string): Promise<{
    body: ReadableStream<Uint8Array>;
    size: number;
  } | null>;
  remove(key: string): Promise<void>;
}

type Environment = Readonly<Record<string, string | undefined>>;

const keyPattern =
  /^mahamm\/attachments\/v1\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}(?:\.thumb\.jpg)?)$/u;
const bucketPattern = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/u;
const storageTimeout = 60_000;

class AttachmentStorageError extends Error {
  constructor() {
    super("Attachment storage is unavailable.");
    this.name = "AttachmentStorageError";
  }
}

function storageFileName(key: string): string {
  const name = keyPattern.exec(key)?.[1];
  if (!name) throw new AttachmentStorageError();
  return name;
}

function isMissingFile(error: unknown) {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function filesystemStorage(directory: string): AttachmentStorage {
  const filePath = (key: string) => join(directory, storageFileName(key));
  return {
    async put(key, bytes) {
      try {
        await writeFile(filePath(key), bytes, { flag: "wx", mode: 0o600 });
      } catch {
        throw new AttachmentStorageError();
      }
    },
    async get(key) {
      try {
        const file = await open(filePath(key), "r");
        try {
          const { size } = await file.stat();
          const body = file.readableWebStream({ autoClose: true });
          return {
            // Node's byte stream uses distinct TypeScript declarations for BYOB.
            body: body as unknown as ReadableStream<Uint8Array>,
            size,
          };
        } catch {
          await file.close();
          throw new AttachmentStorageError();
        }
      } catch (error) {
        if (isMissingFile(error)) return null;
        throw new AttachmentStorageError();
      }
    },
    async remove(key) {
      try {
        await rm(filePath(key), { force: true });
      } catch {
        throw new AttachmentStorageError();
      }
    },
  };
}

function testStorage(env: Environment, directory: string) {
  if (!isAbsolute(directory)) return null;
  try {
    if (!readAuthEnvironment(env).testMode) return null;
    const path = realpathSync(directory);
    if (
      dirname(path) !== realpathSync(tmpdir()) ||
      !basename(path).startsWith("mahamm-attachments-") ||
      !statSync(path).isDirectory()
    )
      return null;
    return filesystemStorage(path);
  } catch {
    return null;
  }
}

function configureStorage(env: Environment): AttachmentStorage | null {
  const directory = env.MAHAMM_TEST_ATTACHMENTS_DIR;
  if (env.NODE_ENV === "development" && directory)
    return testStorage(env, directory);

  const bucket = env.STORAGE_ATTACHMENT_BUCKET?.trim();
  const endpoint = URL.parse(env.STORAGE_ENDPOINT?.trim() ?? "");
  const region = env.STORAGE_REGION?.trim();
  const accessKeyId = env.STORAGE_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.STORAGE_SECRET_ACCESS_KEY?.trim();
  if (
    !bucket ||
    !bucketPattern.test(bucket) ||
    bucket === env.STORAGE_BACKUP_BUCKET?.trim() ||
    !endpoint ||
    endpoint.protocol !== "https:" ||
    endpoint.username ||
    endpoint.password ||
    endpoint.pathname !== "/" ||
    endpoint.search ||
    endpoint.hash ||
    !region ||
    !accessKeyId ||
    !secretAccessKey
  )
    return null;

  const client = new S3Client({
    endpoint: endpoint.href,
    region,
    credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: false,
    maxAttempts: 2,
    requestHandler: {
      connectionTimeout: 5_000,
      requestTimeout: storageTimeout,
    },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  const options = () => ({ abortSignal: AbortSignal.timeout(storageTimeout) });
  return {
    async put(key, bytes, mime) {
      storageFileName(key);
      try {
        await client.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: bytes,
            ContentLength: bytes.byteLength,
            ContentType: mime,
          }),
          options(),
        );
      } catch {
        throw new AttachmentStorageError();
      }
    },
    async get(key) {
      storageFileName(key);
      try {
        const { Body, ContentLength } = await client.send(
          new GetObjectCommand({ Bucket: bucket, Key: key }),
          options(),
        );
        if (!Body) throw new AttachmentStorageError();
        const body = Body.transformToWebStream();
        if (
          ContentLength === undefined ||
          !Number.isSafeInteger(ContentLength) ||
          ContentLength < 0
        ) {
          await body.cancel().catch(() => undefined);
          throw new AttachmentStorageError();
        }
        return { body, size: ContentLength };
      } catch (error) {
        if (
          error instanceof S3ServiceException &&
          error.$metadata.httpStatusCode === 404 &&
          ["NoSuchKey", "NotFound"].includes(error.name)
        )
          return null;
        throw new AttachmentStorageError();
      }
    },
    async remove(key) {
      storageFileName(key);
      try {
        await client.send(
          new DeleteObjectCommand({ Bucket: bucket, Key: key }),
          options(),
        );
      } catch {
        throw new AttachmentStorageError();
      }
    },
  };
}

let runtimeStorage: AttachmentStorage | null | undefined;

export function readAttachmentStorage(
  env: Environment = process.env,
): AttachmentStorage | null {
  if (env !== process.env) return configureStorage(env);
  if (runtimeStorage === undefined) runtimeStorage = configureStorage(env);
  return runtimeStorage;
}
