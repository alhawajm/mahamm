import sharp from "sharp";

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const jpegSignature = Buffer.from([255, 216, 255]);
const largestPreview = 256;
const maxDecodedPixels = 40_000_000;

function isAvif(bytes: Buffer) {
  if (bytes.length < 16 || bytes.toString("latin1", 4, 8) !== "ftyp")
    return false;
  const boxLength = bytes.readUInt32BE(0);
  if (
    boxLength < 16 ||
    boxLength > Math.min(bytes.length, 256) ||
    boxLength % 4 !== 0
  )
    return false;
  const isAvifBrand = (offset: number) =>
    ["avif", "avis"].includes(bytes.toString("latin1", offset, offset + 4));
  if (isAvifBrand(8)) return true;
  for (let offset = 16; offset < boxLength; offset += 4) {
    if (isAvifBrand(offset)) return true;
  }
  return false;
}

function rasterFormat(bytes: Buffer) {
  if (bytes.subarray(0, pngSignature.length).equals(pngSignature)) return "png";
  if (bytes.subarray(0, jpegSignature.length).equals(jpegSignature))
    return "jpeg";
  if (["GIF87a", "GIF89a"].includes(bytes.toString("latin1", 0, 6)))
    return "gif";
  if (
    bytes.toString("latin1", 0, 4) === "RIFF" &&
    bytes.toString("latin1", 8, 12) === "WEBP"
  )
    return "webp";
  return isAvif(bytes) ? "heif" : null;
}

/** Keep the file intact and publish only a newly encoded, metadata-free raster preview. */
export async function makeAttachmentThumbnail(
  bytes: Uint8Array,
): Promise<Uint8Array | null> {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const format = rasterFormat(buffer);
  if (!format) return null;

  try {
    const image = sharp(buffer, {
      failOn: "warning",
      pages: 1,
      limitInputPixels: maxDecodedPixels,
    });
    const metadata = await image.metadata();
    if (
      metadata.format !== format ||
      (format === "heif" && metadata.compression !== "av1")
    )
      return null;
    return await image
      .autoOrient()
      .resize(largestPreview, largestPreview, {
        fit: "inside",
        withoutEnlargement: true,
      })
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      .jpeg({ quality: 82 })
      .timeout({ seconds: 5 })
      .toBuffer();
  } catch {
    return null;
  }
}
