import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import identity from "../../design/brand/mahamm-identity.json";
import fontSource from "../../design/preview/fonts/source.json";
import iconSource from "../../public/icons/source.json";
import {
  DirectionalIcon,
  type DirectionalIconName,
} from "../../src/components/directional-icon";

const projectFile = (path: string) => new URL("../../" + path, import.meta.url);
const sha256 = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function pngDimensions(bytes: Buffer) {
  expect(bytes.subarray(0, 8)).toEqual(pngSignature);
  expect(bytes.subarray(12, 16).toString("ascii")).toBe("IHDR");
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

interface DecodedImage {
  data: Uint8Array;
  info: { width: number; height: number; channels: number };
}
interface Decoder {
  ensureAlpha(): Decoder;
  raw(): Decoder;
  toBuffer(options: { resolveWithObject: true }): Promise<DecodedImage>;
}

// Next already ships Sharp; these checks add no direct/runtime dependency.
const sharp = createRequire(import.meta.resolve("next/package.json"))(
  "sharp",
) as (input: Buffer) => Decoder;

const rgb = (hex: string) =>
  [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16));

async function readPixels(bytes: Buffer) {
  const image = await sharp(bytes)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  expect(image.info.channels).toBe(4);
  return image;
}

function assertRoundedTile({ data, info: { width, height } }: DecodedImage) {
  const pixel = (x: number, y: number) => {
    const offset = (y * width + x) * 4;
    return Array.from(data.subarray(offset, offset + 4));
  };
  const center = Math.floor(width / 2);
  const purple = [...rgb(iconSource.colors.themeColor), 255];
  expect(pixel(center, 0)).toEqual(purple);
  expect(pixel(center, height - 1)).toEqual(purple);
  expect(pixel(center, Math.floor(height / 2))[3]).toBe(255);
  for (const y of [0, height - 1])
    for (const x of [0, width - 1]) expect(pixel(x, y)[3]).toBe(0);
  // Tiny favicon variants can anti-alias the center of the ribbon.
  expect(
    data.some(
      (red, offset) =>
        offset % 4 === 0 &&
        red === 255 &&
        data[offset + 1] === 255 &&
        data[offset + 2] === 255 &&
        data[offset + 3] === 255,
    ),
  ).toBe(true);
}

function includesCodePoint(range: string, codePoint: number): boolean {
  return range.split(",").some((entry) => {
    const [first, last = first] = entry.replace("U+", "").split("-");
    return (
      Number.parseInt(first, 16) <= codePoint &&
      codePoint <= Number.parseInt(last, 16)
    );
  });
}

describe("checked-in brand asset integrity", () => {
  test("pins the product identity geometry used to generate the raster assets", () => {
    expect(iconSource.source).toBe("design/brand/mahamm-identity.json");
    expect(sha256(readFileSync(projectFile(iconSource.source)))).toBe(
      iconSource.sourceSha256,
    );
  });

  test.each([
    ...iconSource.files.map((asset) => ({ ...asset, folder: "icons" })),
    ...iconSource.wordmarkAssets.map((asset) => ({
      ...asset,
      folder: "brand",
    })),
  ])("preserves the recorded byte length and checksum for $file", (asset) => {
    const bytes = readFileSync(
      projectFile(`public/${asset.folder}/${asset.file}`),
    );
    expect(bytes.length).toBe(asset.bytes);
    expect(sha256(bytes)).toBe(asset.sha256);
  });

  test.each([
    ["mahamm-mark.png", identity.mark],
    ["mahamm-wordmark-en.png", identity.latin],
    ["mahamm-wordmark-ar.png", identity.arabic],
  ] as const)(
    "rasterizes %s against its own source dimensions",
    (filename, source) => {
      const bytes = readFileSync(projectFile("public/brand/" + filename));
      expect(pngDimensions(bytes)).toEqual({
        width: source.width * 4,
        height: source.height * 4,
      });
    },
  );

  test.each([
    ["icon-192.png", 192],
    ["icon-512.png", 512],
    ["icon-maskable-512.png", 512],
    ["apple-touch-icon.png", 180],
  ] as const)("provides a square %s at %i pixels", (filename, size) => {
    const bytes = readFileSync(projectFile("public/icons/" + filename));
    expect(pngDimensions(bytes)).toEqual({ width: size, height: size });
  });

  test.each(["icon-192.png", "icon-512.png"])(
    "renders the full rounded tile and ribbon in %s",
    async (filename) => {
      assertRoundedTile(
        await readPixels(readFileSync(projectFile("public/icons/" + filename))),
      );
    },
  );

  test("packages three rendered rounded-tile PNG entries in the favicon ICO", async () => {
    const bytes = readFileSync(projectFile("public/icons/favicon.ico"));
    expect(bytes.readUInt16LE(0)).toBe(0);
    expect(bytes.readUInt16LE(2)).toBe(1);
    expect(bytes.readUInt16LE(4)).toBe(3);
    let nextOffset = 54;
    for (const [index, size] of [16, 32, 48].entries()) {
      const entry = 6 + index * 16;
      const length = bytes.readUInt32LE(entry + 8);
      const offset = bytes.readUInt32LE(entry + 12);
      expect([bytes[entry], bytes[entry + 1]]).toEqual([size, size]);
      expect(bytes.readUInt16LE(entry + 4)).toBe(1);
      expect(bytes.readUInt16LE(entry + 6)).toBe(32);
      expect(offset).toBe(nextOffset);
      expect(offset + length).toBeLessThanOrEqual(bytes.length);
      const png = bytes.subarray(offset, offset + length);
      expect(pngDimensions(png)).toEqual({
        width: size,
        height: size,
      });
      assertRoundedTile(await readPixels(png));
      nextOffset = offset + length;
    }
    expect(nextOffset).toBe(bytes.length);
  });

  test.each(["raedat-wordmark.svg", "raedat-wordmark-white.svg"])(
    "copies %s without recoloring or mirroring its source paths",
    (filename) => {
      const original = readFileSync(projectFile("design/brand/" + filename));
      const shipped = readFileSync(projectFile("public/brand/" + filename));
      expect(shipped).toEqual(original);
      const svg = shipped.toString("utf8");
      expect(svg).toContain('width="125"');
      expect(svg).toContain('height="80"');
    },
  );

  test("derives viewport/manifest colors from the named design tokens", () => {
    const tokens = readFileSync(projectFile("design/tokens.css"), "utf8");
    for (const key of [
      "themeColor",
      "backgroundColor",
      "darkBackgroundColor",
    ] as const) {
      const token = iconSource.colorTokens[key];
      const match = tokens.match(new RegExp(token + ":\\s*(#[0-9a-fA-F]{6})"));
      expect(match?.[1]).toBe(iconSource.colors[key]);
    }
  });

  test("keeps maskable and Apple icons opaque and maskable artwork inside the safe circle", async () => {
    for (const filename of ["icon-maskable-512.png", "apple-touch-icon.png"]) {
      const decoded = await readPixels(
        readFileSync(projectFile("public/icons/" + filename)),
      );
      let transparentPixels = 0;
      let foregroundPixels = 0;
      let outsideSafeCircle = 0;
      const background = rgb(iconSource.colors.themeColor);
      for (let y = 0; y < decoded.info.height; y++) {
        for (let x = 0; x < decoded.info.width; x++) {
          const offset = (y * decoded.info.width + x) * 4;
          if (decoded.data[offset + 3] !== 255) transparentPixels++;
          const distance = background.reduce(
            (sum, channel, index) =>
              sum + (decoded.data[offset + index] - channel) ** 2,
            0,
          );
          if (distance > 4) {
            foregroundPixels++;
            if (
              Math.hypot(
                x + 0.5 - decoded.info.width / 2,
                y + 0.5 - decoded.info.height / 2,
              ) >
              decoded.info.width * 0.4
            )
              outsideSafeCircle++;
          }
        }
      }
      expect(transparentPixels).toBe(0);
      expect(foregroundPixels).toBeGreaterThan(0);
      expect(outsideSafeCircle).toBe(0);
    }
  });
});

describe("licensed font subsets and script isolation", () => {
  test("preserves all six licensed subset files and their registered Unicode ranges", () => {
    const registration = readFileSync(projectFile("src/app/fonts.ts"), "utf8");
    const ranges = [
      ...registration.matchAll(/prop: "unicode-range",\s+value:\s+"([^"]+)"/g),
    ].map((match) => match[1]);
    expect(ranges).toEqual(
      fontSource.packages.map((font) => font.unicode_range),
    );
    expect(
      fontSource.packages.map((font) => font.files.map((file) => file.weight)),
    ).toEqual([
      [400, 500, 700],
      [400, 500, 600],
    ]);
    for (const font of fontSource.packages) {
      const license = readFileSync(
        projectFile("design/preview/fonts/" + font.license_file),
        "utf8",
      );
      expect(license).toContain("SIL OPEN FONT LICENSE");
      for (const file of font.files) {
        const bytes = readFileSync(
          projectFile("design/preview/fonts/" + file.filename),
        );
        expect(bytes.subarray(0, 4).toString("ascii")).toBe("wOF2");
        expect(sha256(bytes)).toBe(file.sha256);
        expect(registration).toContain(file.filename);
      }
    }
  });

  test("assigns Latin letters/Western digits to Montserrat and Arabic letters to Tajawal", () => {
    const [arabic, latin] = fontSource.packages.map(
      (font) => font.unicode_range,
    );
    for (const character of "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789") {
      const point = character.codePointAt(0)!;
      expect(includesCodePoint(arabic, point)).toBe(false);
      expect(includesCodePoint(latin, point)).toBe(true);
    }
    for (const character of "تجاولمهام") {
      const point = character.codePointAt(0)!;
      expect(includesCodePoint(arabic, point)).toBe(true);
      expect(includesCodePoint(latin, point)).toBe(false);
    }
  });
});

describe("audited directional icon rendering", () => {
  const names: readonly DirectionalIconName[] = [
    "arrow-left",
    "arrow-right",
    "chevron-left",
    "chevron-right",
    "chevrons-left",
    "chevrons-right",
    "send",
    "reply",
    "undo",
    "redo",
    "indent-decrease",
    "indent-increase",
  ];
  const excludesNondirectional: Extract<
    DirectionalIconName,
    "check" | "clock" | "search" | "x" | "logo"
  > extends never
    ? true
    : false = true;

  test("excludes nondirectional artwork from its typed API", () => {
    expect(excludesNondirectional).toBe(true);
  });

  test.each(names)(
    "renders %s with RTL mirroring and decorative defaults",
    (name) => {
      const markup = renderToStaticMarkup(
        createElement(DirectionalIcon, { name }),
      );
      expect(markup).toContain("<svg");
      expect(markup).toContain('stroke-width="1.75"');
      expect(markup).toContain("rtl:-scale-x-100");
      expect(markup).toContain('aria-hidden="true"');
      expect(markup).toContain('focusable="false"');
    },
  );

  test("allows a translated accessible label without hiding the meaningful icon", () => {
    const markup = renderToStaticMarkup(
      createElement(DirectionalIcon, {
        name: "arrow-left",
        "aria-label": "رجوع",
      }),
    );
    expect(markup).toContain('aria-label="رجوع"');
    expect(markup).not.toContain('aria-hidden="true"');
  });
});
