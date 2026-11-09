#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { findDesignViolations } from "./design-guards.mjs";
import { sourceFiles } from "./source-files.mjs";

/** @param {string} root @returns {number} */
export function checkDesignTokens(root = "src") {
  let problems = 0;
  for (const file of sourceFiles(root)) {
    const source = readFileSync(file, "utf8");
    for (const violation of findDesignViolations(source, extname(file))) {
      const line = source.slice(0, violation.index).split("\n").length;
      console.error(
        `${file}:${line} "${violation.value}" → ${violation.message}`,
      );
      problems++;
    }
  }
  if (!problems) console.log("All source colors use semantic tokens.");
  return problems;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    process.exitCode = checkDesignTokens(process.argv[2] ?? "src") ? 1 : 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
