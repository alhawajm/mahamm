#!/usr/bin/env node
// Usage: node tools/check-rtl-classes.mjs [dir=src]
// A documented one-line exception requires a trailing "rtl-ok: <reason>" comment.
import { readFileSync } from "node:fs";
import { extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { findRtlViolations } from "./design-guards.mjs";
import { sourceFiles } from "./source-files.mjs";

/** @param {string} root @returns {number} */
export function checkRtlClasses(root = "src") {
  let problems = 0;
  for (const file of sourceFiles(root)) {
    const source = readFileSync(file, "utf8");
    for (const violation of findRtlViolations(source, extname(file))) {
      const line = source.slice(0, violation.index).split("\n").length;
      console.error(
        `${file}:${line} "${violation.value}" → ${violation.message}`,
      );
      problems++;
    }
  }
  if (!problems) console.log("No physical left/right classes found.");
  return problems;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    process.exitCode = checkRtlClasses(process.argv[2] ?? "src") ? 1 : 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
