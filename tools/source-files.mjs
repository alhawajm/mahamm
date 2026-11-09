import { readdirSync, statSync } from "node:fs";
import { extname, join } from "node:path";

const extensions = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".css",
  ".mdx",
]);

/** @param {string} root @returns {string[]} */
export function sourceFiles(root) {
  // A missing source directory is an error, not evidence that a gate passed.
  if (!statSync(root).isDirectory())
    throw new Error(`Source directory is not a directory: ${root}`);
  /** @type {string[]} */
  const files = [];
  for (const item of readdirSync(root, { withFileTypes: true })) {
    if (item.name.startsWith(".") || item.name === "node_modules") continue;
    const path = join(root, item.name);
    if (item.isDirectory()) files.push(...sourceFiles(path));
    else if (item.isFile() && extensions.has(extname(path))) files.push(path);
  }
  return files.sort();
}
