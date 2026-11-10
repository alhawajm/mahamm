#!/usr/bin/env node
// Receives new app credentials on stdin, never in command-line arguments.
import { randomBytes, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const envPath = fileURLToPath(new URL("../.env", import.meta.url));

function configure(payload) {
  if (!payload || typeof payload !== "object")
    throw new Error("Invalid configuration.");
  for (const key of ["tenantId", "clientId", "adminOid"]) {
    if (
      typeof payload[key] !== "string" ||
      payload[key].length !== 36 ||
      !guid.test(payload[key])
    )
      throw new Error("Invalid identifier.");
  }
  if (
    typeof payload.adminEmail !== "string" ||
    /[\r\n\0]/.test(payload.adminEmail) ||
    !/^[a-z0-9._+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/i.test(payload.adminEmail)
  )
    throw new Error("Invalid bootstrap email.");
  if (
    typeof payload.clientSecret !== "string" ||
    /[\r\n\0]/.test(payload.clientSecret) ||
    payload.clientSecret.length < 20 ||
    payload.clientSecret.length > 4096 ||
    guid.test(payload.clientSecret) ||
    !/^[a-z0-9._~+\/=-]+$/i.test(payload.clientSecret)
  )
    throw new Error("Invalid credential value.");

  if (
    existsSync(envPath) &&
    (!lstatSync(envPath).isFile() || lstatSync(envPath).isSymbolicLink())
  )
    throw new Error("Invalid environment target.");
  const source = existsSync(envPath)
    ? readFileSync(envPath, "utf8")
    : readFileSync(new URL("../.env.example", import.meta.url), "utf8");
  const current = parseEnv(source);
  const canonicalCurrent = new Map(
    Object.entries(current).map(([key, value]) => [key.toUpperCase(), value]),
  );
  const values = new Map([
    ["AUTH_URL", "http://localhost:3000"],
    ["AUTH_MICROSOFT_ENTRA_ID_ID", payload.clientId.toLowerCase()],
    ["AUTH_MICROSOFT_ENTRA_ID_SECRET", payload.clientSecret],
    [
      "AUTH_MICROSOFT_ENTRA_ID_ISSUER",
      `https://login.microsoftonline.com/${payload.tenantId.toLowerCase()}/v2.0`,
    ],
    ["ADMIN_EMAILS", payload.adminEmail.toLowerCase()],
    ["ADMIN_MICROSOFT_OIDS", payload.adminOid.toLowerCase()],
    ["AUTH_TEST_MODE", "0"],
  ]);
  values.set(
    "AUTH_SECRET",
    canonicalCurrent.get("AUTH_SECRET")?.trim()
      ? canonicalCurrent.get("AUTH_SECRET")
      : randomBytes(48).toString("base64url"),
  );
  const seen = new Set();
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const lines = source.split(/\r?\n/).flatMap((line) => {
    const match = /^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=/i.exec(line);
    const key = match?.[1].toUpperCase();
    if (!key || !values.has(key)) return [line];
    if (seen.has(key)) return [];
    seen.add(key);
    return [`${key}=${JSON.stringify(values.get(key))}`];
  });
  for (const [key, value] of values)
    if (!seen.has(key)) lines.push(`${key}=${JSON.stringify(value)}`);
  const updated = lines.join(newline).replace(/(?:\r?\n)*$/, newline);
  const rendered = parseEnv(updated);
  for (const [key, value] of values) {
    if (rendered[key] !== value)
      throw new Error("Environment serialization failed.");
  }
  for (const [key, value] of Object.entries(current)) {
    if (!values.has(key.toUpperCase()) && rendered[key] !== value)
      throw new Error("Unrelated environment settings changed.");
  }
  const tempPath = `${envPath}.auth-${randomUUID()}`;
  try {
    writeFileSync(tempPath, "", { mode: 0o600, flag: "wx" });
    if (process.platform === "win32") {
      const identity = execFileSync("whoami", ["/user", "/fo", "csv", "/nh"], {
        encoding: "utf8",
      });
      const sid = identity.match(/S-1-5-\d+(?:-\d+)+/i)?.[0];
      if (!sid) throw new Error("Cannot protect the environment file.");
      execFileSync(
        "icacls",
        [
          tempPath,
          "/inheritance:r",
          "/grant:r",
          `*${sid}:(F)`,
          "*S-1-5-18:(F)",
          "*S-1-5-32-544:(F)",
        ],
        { stdio: "pipe" },
      );
    }
    writeFileSync(tempPath, updated, { encoding: "utf8", mode: 0o600 });
    renameSync(tempPath, envPath);
  } finally {
    if (existsSync(tempPath)) unlinkSync(tempPath);
  }
  return {
    configured: true,
    tenantId: payload.tenantId,
    clientId: payload.clientId,
    fixtureSignIn: false,
  };
}

// Use a private pipe/file input; never paste credentials into an echoed terminal.
if (process.stdin.isTTY) {
  console.error("Entra configuration requires a private stdin pipe.");
  process.exit(1);
}
process.stdin.setEncoding("utf8");
let buffer = "";
let finished = false;
console.log("READY_FOR_ENTRA_CONFIGURATION");
process.stdin.on("data", (chunk) => {
  if (finished) return;
  buffer += chunk;
  if (!buffer.includes("\n") && buffer.length <= 16_384) return;
  finished = true;
  try {
    if (buffer.length > 16_384) throw new Error("Input too large.");
    const result = configure(JSON.parse(buffer.slice(0, buffer.indexOf("\n"))));
    console.log(JSON.stringify(result));
  } catch {
    // Do not print parser errors, input, existing environment values or stack traces.
    console.error(
      "Entra configuration failed; no credential values were printed.",
    );
    process.exitCode = 1;
  } finally {
    buffer = "";
    process.stdin.pause();
    process.stdin.destroy();
  }
});
process.stdin.on("end", () => {
  if (!finished) {
    console.error(
      "Entra configuration requires one complete JSON line on stdin.",
    );
    process.exitCode = 1;
  }
});
