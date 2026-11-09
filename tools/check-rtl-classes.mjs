#!/usr/bin/env node
// Fails if source files use physical (left/right) Tailwind classes or CSS properties.
// Use logical equivalents instead: ms-/me-/ps-/pe-/start-/end-/text-start/text-end/rounded-s-/rounded-e-/border-s/border-e.
// Usage: node tools/check-rtl-classes.mjs [dir=src]
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, extname } from "node:path";

const root = process.argv[2] ?? "src";
const exts = new Set([".ts", ".tsx", ".js", ".jsx", ".css", ".mdx"]);
const banned = [
  /(?<![\w-])-?m[lr]-[\w[\].\/-]+/,            // ml-4, mr-auto, -ml-2
  /(?<![\w-])p[lr]-[\w[\].\/-]+/,              // pl-4, pr-2
  /(?<![\w-])-?(left|right)-[\w[\].\/-]+/,     // left-0, right-4
  /(?<![\w-])text-(left|right)(?![\w-])/,
  /(?<![\w-])rounded-[lr](-[\w[\]]+)?(?![\w-])/,
  /(?<![\w-])rounded-(tl|tr|bl|br)(-[\w[\]]+)?(?![\w-])/,
  /(?<![\w-])border-[lr](-[\w[\]]+)?(?![\w-])/,
  /(?<![\w-])float-(left|right)(?![\w-])/,
  /(?<![\w-])space-x-reverse(?![\w-])/,
  /(?<![\w-])flex-row-reverse(?![\w-])/,
];
// Raw CSS properties: checked in .css files only (avoids false positives in JS objects).
const bannedCss = [
  /\b(margin|padding|border)-(left|right)\b/,
  /(?<![\w-])(left|right)\s*:/,
  /text-align\s*:\s*(left|right)/,
  /float\s*:\s*(left|right)/,
];
// Lines may opt out with a trailing comment: // rtl-ok: <reason>
const optOut = /rtl-ok:/;

let problems = 0;
function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else if (exts.has(extname(name))) check(p);
  }
}
function check(file) {
  const rules = extname(file) === ".css" ? [...banned, ...bannedCss] : banned;
  readFileSync(file, "utf8").split("\n").forEach((line, i) => {
    if (optOut.test(line)) return;
    for (const re of rules) {
      const m = line.match(re);
      if (m) {
        problems++;
        console.log(`${file}:${i + 1}  "${m[0].trim()}"  → use a logical (start/end) equivalent`);
        break;
      }
    }
  });
}
try { walk(root); } catch (e) { if (e.code !== "ENOENT") throw e; }
if (problems) { console.log(`\n${problems} physical direction usage(s) found.`); process.exit(1); }
console.log("No physical left/right classes found.");
