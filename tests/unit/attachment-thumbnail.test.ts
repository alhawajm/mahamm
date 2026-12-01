import { crc32 } from "node:zlib";
import sharp from "sharp";
import { expect, test } from "vitest";
import { makeAttachmentThumbnail } from "../../src/server/attachments/thumbnail";

const fixture = (width: number, height: number) =>
  sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 70, g: 25, b: 180, alpha: 0.7 },
    },
  });

test.each(["png", "jpeg", "webp", "gif", "avif"] as const)(
  "re-encodes %s previews as a bounded metadata-free JPEG",
  async (format) => {
    const original = await fixture(640, 320)[format]().toBuffer();
    const output = await makeAttachmentThumbnail(original);
    expect(output).toBeInstanceOf(Uint8Array);
    expect(await sharp(output!).metadata()).toMatchObject({
      format: "jpeg",
      width: 256,
      height: 128,
      hasAlpha: false,
      hasProfile: false,
    });
  },
);

test("does not enlarge a thumbnail and strips source orientation metadata", async () => {
  const original = await fixture(17, 13)
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
  expect((await sharp(original).metadata()).exif).toBeInstanceOf(Buffer);
  const output = await makeAttachmentThumbnail(original);
  const info = await sharp(output!).metadata();
  expect(info).toMatchObject({ width: 13, height: 17, hasProfile: false });
  expect(info.exif).toBeUndefined();
  expect(info.orientation).toBeUndefined();
});

test.each([
  Buffer.from(
    "<svg xmlns='http://www.w3.org/2000/svg' width='1' height='1'></svg>",
  ),
  Buffer.from("<!doctype html><article>Document bytes</article>"),
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  Buffer.from([255, 216, 255]),
  Buffer.from(""),
])(
  "falls back to a file download for non-raster or broken data %#",
  async (bytes) => {
    expect(await makeAttachmentThumbnail(bytes)).toBeNull();
  },
);

test("declines to decode an image above the pixel cap", async () => {
  const bytes = await fixture(8, 8).png().toBuffer();
  // Rewrite just the fixture's IHDR dimensions and checksum so the header is valid.
  bytes.writeUInt32BE(10_000, 16);
  bytes.writeUInt32BE(10_000, 20);
  bytes.writeUInt32BE(crc32(bytes.subarray(12, 29)), 29);
  expect(await makeAttachmentThumbnail(bytes)).toBeNull();
});
