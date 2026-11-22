import { mkdir, writeFile, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const root = fileURLToPath(new URL("../", import.meta.url));
const source = "design/brand/mahamm-identity.json";
const sourceString = await readFile(join(root, source), "utf8");
const identity = JSON.parse(sourceString);
const iconOutput = join(root, "public", "icons");
const brandOutput = join(root, "public", "brand");
await mkdir(iconOutput, { recursive: true });
await mkdir(brandOutput, { recursive: true });
const tokenCss = await readFile(join(root, "design", "tokens.css"), "utf8");
const colorTokens = {
  themeColor: "--brand-purple",
  backgroundColor: "--color-bg",
  darkBackgroundColor: "--brand-black",
};
function token(name) {
  const match = tokenCss.match(new RegExp(name + ":\\s*(#[a-fA-F0-9]{6})"));
  if (!match) throw new Error("Missing brand token " + name);
  return match[1];
}
const colors = Object.fromEntries(
  Object.entries(colorTokens).map(([key, name]) => [key, token(name)]),
);
const font = (await readFile(join(root, identity.arabic.font))).toString(
  "base64",
);
const ink = token("--brand-black");
const onPurple = token("--color-on-primary");

const browser = await chromium.launch({ headless: true });
let assets;
try {
  const page = await browser.newPage();
  assets = await page.evaluate(
    async ({ identity, font, colors, ink, onPurple }) => {
      const face = new FontFace(
        "Mahamm Arabic source",
        "url(data:font/woff2;base64," + font + ")",
        { weight: "700" },
      );
      document.fonts.add(await face.load());
      function render(width, height, scale, draw) {
        const canvas = document.createElement("canvas");
        canvas.width = width * scale;
        canvas.height = height * scale;
        const ctx = canvas.getContext("2d");
        ctx.scale(scale, scale);
        draw(ctx);
        return canvas.toDataURL("image/png").split(",")[1];
      }
      function mark(ctx, size, x = 0, y = 0) {
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(size / identity.mark.width, size / identity.mark.width);
        for (const path of identity.mark.paths) ctx.fill(new Path2D(path));
        ctx.restore();
      }
      const letterMasks = {};
      letterMasks["mahamm-mark.png"] = render(
        identity.mark.width,
        identity.mark.height,
        4,
        (ctx) => {
          ctx.fillStyle = ink;
          mark(ctx, identity.mark.width);
        },
      );
      letterMasks["mahamm-wordmark-en.png"] = render(
        identity.latin.width,
        identity.latin.height,
        4,
        (ctx) => {
          const { offsetY, strokeWidth, paths, offsets } = identity.latin;
          ctx.translate(0, offsetY);
          ctx.strokeStyle = ink;
          ctx.lineWidth = strokeWidth;
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          for (const [index, path] of paths.entries()) {
            ctx.save();
            ctx.translate(offsets[index], 0);
            ctx.stroke(new Path2D(path));
            ctx.restore();
          }
        },
      );
      letterMasks["mahamm-wordmark-ar.png"] = render(
        identity.arabic.width,
        identity.arabic.height,
        4,
        (ctx) => {
          const { size, baseline, right, connectedText, finalPath, offsetY } =
            identity.arabic;
          ctx.translate(0, offsetY);
          ctx.fillStyle = ink;
          ctx.direction = "rtl";
          ctx.textAlign = "right";
          ctx.font = "700 " + size + "px 'Mahamm Arabic source'";
          ctx.fillText(connectedText, right, baseline);
          ctx.fill(new Path2D(finalPath), "evenodd");
        },
      );
      function icon(size, opaque) {
        return render(size, size, 1, (ctx) => {
          ctx.fillStyle = colors.themeColor;
          if (opaque) ctx.fillRect(0, 0, size, size);
          else {
            const outline = new Path2D();
            outline.roundRect(0, 0, size, size, size * 0.23);
            ctx.fill(outline);
          }
          const markSize = size * 0.65625;
          ctx.fillStyle = onPurple;
          const height =
            (markSize * identity.mark.height) / identity.mark.width;
          mark(ctx, markSize, (size - markSize) / 2, (size - height) / 2);
        });
      }
      return {
        letterMasks,
        icons: {
          "icon-192.png": icon(192, false),
          "icon-512.png": icon(512, false),
          "icon-maskable-512.png": icon(512, true),
          "apple-touch-icon.png": icon(180, true),
        },
        favicon: [16, 32, 48].map((size) => [size, icon(size, false)]),
      };
    },
    { identity, font, colors, ink, onPurple },
  );
} finally {
  await browser.close();
}

function ico(entries) {
  const header = Buffer.alloc(6 + entries.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  const buffers = [];
  let offset = header.length;
  for (const [index, [size, base64]] of entries.entries()) {
    const entry = 6 + index * 16;
    const png = Buffer.from(base64, "base64");
    header[entry] = size;
    header[entry + 1] = size;
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(png.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += png.length;
    buffers.push(png);
  }
  return Buffer.concat([header, ...buffers]);
}
const sha256 = (input) => createHash("sha256").update(input).digest("hex");
const descriptions = {
  "icon-192.png": { width: 192, height: 192, purpose: "any", opaque: false },
  "icon-512.png": { width: 512, height: 512, purpose: "any", opaque: false },
  "icon-maskable-512.png": {
    width: 512,
    height: 512,
    purpose: "maskable",
    opaque: true,
  },
  "apple-touch-icon.png": {
    width: 180,
    height: 180,
    purpose: "apple-touch",
    opaque: true,
  },
  "favicon.ico": { sizes: [16, 32, 48], purpose: "favicon", opaque: false },
};
const rendered = [
  ...Object.entries(assets.icons).map(([name, data]) => [
    name,
    Buffer.from(data, "base64"),
  ]),
  ["favicon.ico", ico(assets.favicon)],
];
const files = [];
for (const [file, contents] of rendered) {
  await writeFile(join(iconOutput, file), contents);
  files.push({
    file,
    format: file.endsWith(".ico") ? "ico" : "png",
    ...descriptions[file],
    bytes: contents.length,
    sha256: sha256(contents),
  });
}
const wordmarkAssets = [];
for (const [file, data] of Object.entries(assets.letterMasks)) {
  const contents = Buffer.from(data, "base64");
  await writeFile(join(brandOutput, file), contents);
  wordmarkAssets.push({
    file,
    bytes: contents.length,
    sha256: sha256(contents),
  });
}
const manifest = {
  source,
  sourceSha256: sha256(sourceString),
  tokensSource: "design/tokens.css",
  colors,
  colorTokens,
  renderer: "Chromium Canvas 2D",
  recipe: {
    ordinary: "Round purple tile with centered hand-drawn ribbon.",
    maskable:
      "Opaque purple canvas with the ribbon inside the 40% radius safe circle.",
    favicon: "ICO with PNG images at 16, 32 and 48 px.",
  },
  files,
  wordmarkAssets,
};
await writeFile(
  join(iconOutput, "source.json"),
  JSON.stringify(manifest, null, 2) + "\n",
);
console.log(
  `Rendered ${files.length} icons and ${wordmarkAssets.length} logo assets.`,
);
