import { readdirSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";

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
  const generatedClient = resolve(root, "generated", "prisma");

  /** @param {string} directory */
  function walk(directory) {
    for (const item of readdirSync(directory, { withFileTypes: true })) {
      if (item.name.startsWith(".") || item.name === "node_modules") continue;
      const path = join(directory, item.name);
      // Only the top-level generated client is excluded, not nested authored code.
      if (resolve(path) === generatedClient) continue;
      if (item.isDirectory()) walk(path);
      else if (item.isFile() && extensions.has(extname(path))) files.push(path);
    }
  }

  walk(root);
  return files.sort();
}
