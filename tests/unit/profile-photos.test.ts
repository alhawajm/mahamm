import sharp from "sharp";
import { expect, test, vi } from "vitest";
import type { Prisma } from "../../src/generated/prisma/client";
import { fixedClock } from "../../src/lib/clock";
import { refreshMicrosoftProfilePhoto } from "../../src/server/services/profile-photos";
import type { TaskDatabase } from "../../src/server/services/task-transaction";

const clock = fixedClock(new Date("2026-10-28T07:00:00.000Z"));
const userId = "profile-photo-user";
const token = "fixture-token";

function refreshFixture() {
  const upsert = vi.fn().mockResolvedValue({});
  const transaction = {
    user: {
      findFirst: vi.fn().mockResolvedValue({
        microsoftOid: "profile-photo-oid",
        profilePhoto: null,
      }),
    },
    userProfilePhoto: { upsert },
  } as unknown as Prisma.TransactionClient;
  const run = <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) =>
    work(transaction);
  // The service uses only the transaction callback overload.
  const database: TaskDatabase = {
    $transaction: run as TaskDatabase["$transaction"],
  };
  const fetcher = vi.fn<typeof fetch>();
  const refresh = () =>
    refreshMicrosoftProfilePhoto(database, userId, token, clock, fetcher);
  return { refresh, fetcher, upsert };
}

test("requests only the signed-in user's small photo and stores normalized JPEG bytes", async () => {
  const input = await sharp({
    create: { width: 60, height: 80, channels: 3, background: "#7ba4aa" },
  })
    .withMetadata()
    .png()
    .toBuffer();
  const { refresh, fetcher, upsert } = refreshFixture();
  fetcher.mockResolvedValue(new Response(new Uint8Array(input)));

  await refresh();

  expect(fetcher).toHaveBeenCalledExactlyOnceWith(
    "https://graph.microsoft.com/v1.0/me/photos/48x48/$value",
    {
      headers: { Authorization: "Bearer fixture-token" },
      cache: "no-store",
      redirect: "error",
      signal: expect.any(AbortSignal),
    },
  );
  expect(upsert).toHaveBeenCalledTimes(1);
  const { create, update, where } = upsert.mock.calls[0][0];
  expect(where).toEqual({ userId });
  expect(create).toEqual({ userId, ...update });
  expect(update.checkedAt).toEqual(clock.now());
  const output = await sharp(update.photo).metadata();
  expect(output).toMatchObject({ format: "jpeg", width: 48, height: 48 });
  expect(output.exif).toBeUndefined();
  expect(output.icc).toBeUndefined();
});

test.each(["invalid", "oversized"])(
  "cancels the response before reading an %s declared photo size",
  async (declaredSize) => {
    const { refresh, fetcher, upsert } = refreshFixture();
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel });
    fetcher.mockResolvedValue(
      new Response(body, {
        headers: {
          "content-length": declaredSize === "invalid" ? "many" : "131073",
        },
      }),
    );

    await refresh();

    expect(cancel).toHaveBeenCalledTimes(1);
    expect(upsert).not.toHaveBeenCalled();
  },
);

test("cancels a photo stream immediately when its actual transfer exceeds the cap", async () => {
  const { refresh, fetcher, upsert } = refreshFixture();
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(100 * 1024));
      controller.enqueue(new Uint8Array(32 * 1024));
    },
    cancel,
  });
  fetcher.mockResolvedValue(new Response(body));

  await refresh();

  expect(cancel).toHaveBeenCalledTimes(1);
  expect(upsert).not.toHaveBeenCalled();
});

test("discards untrusted photo formats and keeps the cache unchanged", async () => {
  const { refresh, fetcher, upsert } = refreshFixture();
  fetcher.mockResolvedValue(
    new Response(
      '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"/>',
      {
        headers: { "content-type": "image/jpeg" },
      },
    ),
  );

  await refresh();

  expect(upsert).not.toHaveBeenCalled();
});

test("limits pixels before resizing a highly compressed raster", async () => {
  const { refresh, fetcher, upsert } = refreshFixture();
  const input = await sharp({
    create: { width: 1001, height: 1000, channels: 3, background: "#ffffff" },
  })
    .png()
    .toBuffer();
  fetcher.mockResolvedValue(new Response(new Uint8Array(input)));

  await refresh();

  expect(upsert).not.toHaveBeenCalled();
});
