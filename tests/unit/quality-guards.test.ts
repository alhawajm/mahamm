import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import { RuleTester } from "eslint";
import { describe, expect, it } from "vitest";
import {
  findDesignViolations,
  findRtlViolations,
} from "../../tools/design-guards.mjs";
import mahamm, { noLiteralUiStrings } from "../../tools/eslint-rules.mjs";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

describe("semantic color guard", () => {
  it.each([
    "bg-blue-500",
    "hover:text-purple-600/80",
    "dark:!border-s-red-500",
    "ring-offset-gray-100",
    "fill-white",
    "bg-[red]",
    "text-[color:rebeccapurple]",
    'style={{ color: "#fff" }}',
    'style={{ color: "red" }}',
    'style={{ "color": "salmon" }}',
    "style={{ color: `rebeccapurple` }}",
    'style={{ backgroundColor: "rgb(255, 0, 0)" }}',
    '<svg fill="red" />',
    '<svg stroke={"salmon"} />',
    '<svg fill={ready ? "red" : "blue"} />',
    '<stop stopColor="rebeccapurple" />',
  ])("rejects unthemed UI color %s", (value) => {
    expect(findDesignViolations(value, ".tsx").length).toBeGreaterThan(0);
  });
  it.each([
    "bg-primary text-text-muted border-border",
    "hover:bg-surface-2 text-primary-soft-text",
    "bg-[var(--color-surface)]",
    'style={{ color: "var(--color-primary)" }}',
    'style={{ color: "rgb( var(--color-primary-channels))" }}',
    'const project = "Orange";',
    '<svg fill="currentColor" stroke="var(--color-primary)" />',
    "text-center inline-flex ms-4",
  ])("allows token-based or non-color source %s", (value) => {
    expect(findDesignViolations(value, ".tsx")).toEqual([]);
  });
  it("rejects CSS named colors and raw custom-property values", () => {
    expect(
      findDesignViolations(
        ".a { color: salmon; --bad: #fff; border: 1px solid blue; }",
        ".css",
      ),
    ).toHaveLength(3);
    expect(
      findDesignViolations(
        ".a { color: var(--color-text); background: var(--color-surface); }",
        ".css",
      ),
    ).toEqual([]);
    expect(
      findDesignViolations(".a { color: var(--color-text, red); }", ".css"),
    ).toHaveLength(1);
  });
});

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: "module",
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});
ruleTester.run(
  "semantic color ESLint integration",
  mahamm.rules["semantic-colors"],
  {
    valid: ['<div className="bg-primary text-text ms-4" />'],
    invalid: [
      {
        code: '<div className="hover:bg-blue-500" />',
        errors: [{ messageId: "violation" }],
      },
    ],
  },
);
ruleTester.run(
  "logical layout ESLint integration",
  mahamm.rules["logical-layout"],
  {
    valid: ['<div className="ps-4 text-start" />'],
    invalid: [
      {
        code: '<div className="sm:-ml-4" />',
        errors: [{ messageId: "violation" }],
      },
    ],
  },
);

describe("logical layout guard", () => {
  it.each([
    "ml-4",
    "-mr-2",
    "sm:hover:pl-[5px]",
    "rtl:!left-0",
    "text-right",
    "rounded-tr-lg",
    "border-l-2",
    "float-left",
    "flex-row-reverse",
  ])("rejects %s", (value) => {
    expect(findRtlViolations(value).length).toBeGreaterThan(0);
  });
  it("accepts logical utilities and requires a reason for exceptions", () => {
    expect(
      findRtlViolations(
        "ms-4 -me-2 ps-4 end-0 text-start rounded-se-lg border-s",
      ),
    ).toEqual([]);
    expect(
      findRtlViolations('"ml-4" // rtl-ok: fixed-coordinate canvas'),
    ).toEqual([]);
    expect(findRtlViolations('"ml-4" // rtl-ok:')).toHaveLength(1);
  });
  it("rejects physical CSS while allowing logical CSS", () => {
    expect(
      findRtlViolations(".a { margin-left: 1rem; text-align: right; }", ".css")
        .length,
    ).toBeGreaterThan(0);
    expect(
      findRtlViolations(
        ".a { margin-inline-start: 1rem; text-align: start; }",
        ".css",
      ),
    ).toEqual([]);
  });
});

describe("command-line quality gates", () => {
  it.each(["check-design-tokens.mjs", "check-rtl-classes.mjs"])(
    "%s ignores only the top-level generated client and still checks nested authored code",
    (tool) => {
      const tempRoot = resolve(tmpdir());
      const fixture = mkdtempSync(join(tempRoot, "mahamm-guard-test-"));
      const generatedDirectory = join(fixture, "generated", "prisma");
      const authoredDirectory = join(
        fixture,
        "components",
        "generated",
        "prisma",
      );
      const generatedFile = join(generatedDirectory, "client.tsx");
      const authoredFile = join(authoredDirectory, "panel.tsx");
      const runGuard = () =>
        spawnSync(process.execPath, [resolve("tools", tool), fixture], {
          encoding: "utf8",
        });

      try {
        mkdirSync(generatedDirectory, { recursive: true });
        writeFileSync(generatedFile, '<div className="bg-blue-500 ml-4" />');
        writeFileSync(
          join(fixture, "page.tsx"),
          '<div className="bg-primary ms-4" />',
        );
        expect(runGuard().status).toBe(0);

        mkdirSync(authoredDirectory, { recursive: true });
        writeFileSync(authoredFile, '<div className="bg-blue-500 ml-4" />');
        const rejected = runGuard();
        expect(rejected.status).toBe(1);
        expect(rejected.stderr).toContain(authoredFile);
        expect(rejected.stderr).not.toContain(generatedFile);

        writeFileSync(authoredFile, '<div className="bg-primary ms-4" />');
        expect(runGuard().status).toBe(0);
      } finally {
        if (
          !resolve(fixture).startsWith(tempRoot + sep) ||
          !basename(fixture).startsWith("mahamm-guard-test-")
        )
          throw new Error("Unexpected test fixture path");
        rmSync(fixture, { recursive: true, force: true });
      }
    },
  );

  it("rejects palette/physical fixtures, accepts tokens, and fails missing directories", () => {
    const tempRoot = resolve(tmpdir());
    const fixture = mkdtempSync(join(tempRoot, "mahamm-guard-test-"));
    try {
      writeFileSync(
        join(fixture, "sample.tsx"),
        '<div className="bg-blue-500 ml-4" />',
      );
      for (const tool of ["check-design-tokens.mjs", "check-rtl-classes.mjs"])
        expect(
          spawnSync(process.execPath, [resolve("tools", tool), fixture]).status,
        ).toBe(1);
      writeFileSync(
        join(fixture, "sample.tsx"),
        '<div className="bg-primary ms-4" />',
      );
      for (const tool of ["check-design-tokens.mjs", "check-rtl-classes.mjs"]) {
        expect(() =>
          execFileSync(process.execPath, [resolve("tools", tool), fixture]),
        ).not.toThrow();
        expect(
          spawnSync(process.execPath, [
            resolve("tools", tool),
            join(fixture, "missing"),
          ]).status,
        ).toBe(1);
      }
    } finally {
      // Verify the absolute disposable directory before recursively removing it.
      if (
        !resolve(fixture).startsWith(tempRoot + sep) ||
        !basename(fixture).startsWith("mahamm-guard-test-")
      )
        throw new Error("Unexpected test fixture path");
      rmSync(fixture, { recursive: true, force: true });
    }
  });
});

new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: "module",
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
}).run("translated JSX", noLiteralUiStrings, {
  valid: [
    '<p>{t("welcome")}</p>',
    "<p> × </p>",
    "<p>{count}</p>",
    '<input aria-label={t("capture.label")} placeholder={t("capture.hint")} />',
    '<img alt="" src="/brand.svg" />',
    '<p>{["×", t("message")]}</p>',
  ],
  invalid: [
    { code: "<p>Welcome</p>", errors: [{ messageId: "literal" }] },
    { code: "<p>أهلاً</p>", errors: [{ messageId: "literal" }] },
    { code: '<p>{"Welcome"}</p>', errors: [{ messageId: "literal" }] },
    { code: "<p>{`Hello ${name}`}</p>", errors: [{ messageId: "literal" }] },
    { code: '<p>{ready && "Ready"}</p>', errors: [{ messageId: "literal" }] },
    { code: '<p>{"Hello " + name}</p>', errors: [{ messageId: "literal" }] },
    {
      code: '<p>{["First", t("second")]}</p>',
      errors: [{ messageId: "literal" }],
    },
    {
      code: '<p>{ready ? "Ready" : "Waiting"}</p>',
      errors: [{ messageId: "literal" }],
    },
    {
      code: '<input aria-label="Task" placeholder="Add a task" />',
      errors: [{ messageId: "literal" }, { messageId: "literal" }],
    },
    { code: '<button title={"Add"} />', errors: [{ messageId: "literal" }] },
    {
      code: '<input aria-label={"Task"} />',
      errors: [{ messageId: "literal" }],
    },
    {
      code: '<img alt="Logo" src="/brand.svg" />',
      errors: [{ messageId: "literal" }],
    },
  ],
});
