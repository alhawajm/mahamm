#!/usr/bin/env node
// Checks every text/UI color pair in design/tokens.css against WCAG 2.2 AA.
// Usage: node tools/check-contrast.mjs   (exit code 1 if any pair fails)
// Run in CI and after any token change.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "..", "design", "tokens.css"), "utf8");

function block(selectorRegex) {
  const m = css.match(selectorRegex);
  if (!m) throw new Error("Block not found: " + selectorRegex);
  const vars = {};
  for (const [, name, value] of m[1].matchAll(
    /--([\w-]+):\s*(#[0-9A-Fa-f]{6})/g,
  ))
    vars[name] = value;
  return vars;
}
const light = block(/:root\s*\{([\s\S]*?)\n\}/);
const dark = {
  ...light,
  ...block(/:root\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/),
};

const lum = (hex) => {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

// [foreground, background, minimum ratio]
const TEXT = 4.5,
  UI = 3;
const pairs = [
  ["color-text", "color-bg", TEXT],
  ["color-text", "color-surface", TEXT],
  ["color-text", "color-surface-2", TEXT],
  ["color-text-muted", "color-bg", TEXT],
  ["color-text-muted", "color-surface", TEXT],
  ["color-text-muted", "color-surface-2", TEXT],
  ["color-text-subtle", "color-bg", TEXT],
  ["color-text-subtle", "color-surface", TEXT],
  ["color-border-strong", "color-surface", UI],
  ["color-border-strong", "color-bg", UI],
  ["color-primary", "color-surface", TEXT],
  ["color-primary", "color-bg", TEXT],
  ["color-on-primary", "color-primary", TEXT],
  ["color-primary-soft-text", "color-primary-soft", TEXT],
  ["color-text", "color-primary-soft", TEXT],
  ["color-text-muted", "color-primary-soft", TEXT],
  ["color-primary", "color-primary-soft", UI],
  ["color-focus", "color-primary-soft", UI],
  ["color-focus", "color-surface", UI],
  ["color-focus", "color-bg", UI],
  ["color-accent", "color-surface", TEXT],
  ["color-accent", "color-accent-soft", TEXT],
  ["color-on-accent", "color-accent-fill", TEXT],
  ["color-status-todo", "color-status-todo-soft", TEXT],
  ["color-status-progress", "color-status-progress-soft", TEXT],
  ["color-status-review", "color-status-review-soft", TEXT],
  ["color-status-done", "color-status-done-soft", TEXT],
  ["color-status-dropped", "color-status-dropped-soft", TEXT],
  ["color-status-progress", "color-surface", TEXT],
  ["color-status-review", "color-surface", TEXT],
  ["color-status-done", "color-surface", TEXT],
  ["color-success", "color-success-soft", TEXT],
  ["color-warning", "color-warning-soft", TEXT],
  ["color-danger", "color-danger-soft", TEXT],
  ["color-success", "color-surface", TEXT],
  ["color-warning", "color-surface", TEXT],
  ["color-warning", "color-primary-soft", TEXT],
  ["color-warning", "color-status-progress-soft", TEXT],
  ["color-danger", "color-surface", TEXT],
  ["chart-series-1", "color-surface", UI],
  ["chart-done", "color-surface", UI],
  ["chart-review", "color-surface", UI],
  ["chart-progress", "color-surface", UI],
  ["chart-axis", "color-surface", UI],
];

let failed = 0;
for (const [theme, vars] of [
  ["light", light],
  ["dark", dark],
]) {
  console.log(`\n== ${theme}`);
  for (const [fg, bg, min] of pairs) {
    const r = ratio(vars[fg], vars[bg]);
    const ok = r >= min;
    if (!ok) failed++;
    console.log(
      `${ok ? "PASS" : "FAIL"}  ${r.toFixed(2).padStart(5)}  (min ${min})  ${fg} on ${bg}`,
    );
  }
}
console.log(
  failed ? `\n${failed} pair(s) failed.` : "\nAll pairs pass WCAG 2.2 AA.",
);
process.exit(failed ? 1 : 0);
