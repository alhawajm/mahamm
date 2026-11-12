import { describe, expect, test } from "vitest";
import {
  projectArchiveInputSchema,
  projectCreateInputSchema,
  projectListInputSchema,
  projectPinInputSchema,
  projectTaskFiltersSchema,
  projectUpdateInputSchema,
} from "../../src/lib/projects";
import { can, type Actor } from "../../src/server/auth/permissions";

describe("project inputs", () => {
  test("trims the name and applies only documented creation defaults", () => {
    expect(
      projectCreateInputSchema.parse({ name: "  فريق Website  " }),
    ).toEqual({ name: "فريق Website", type: "STANDARD", departmentIds: [] });
  });
  test.each([
    {},
    { name: "  " },
    { name: "bad\u0000text" },
    { name: "Project", ownerId: "" },
    { name: "Project", departmentIds: ["dept", "dept"] },
    { name: "Project", departmentIds: [""] },
    { name: "Project", type: "CUSTOM" },
    { name: "Project", eventDate: "2026-02-29" },
    { name: "Project", eventDate: "0000-01-01" },
    { name: "Project", eventDate: "2026-2-01" },
    { name: "Project", status: "ARCHIVED" },
    { name: "Project", pinned: true },
    { name: "Project", createdAt: "2026-10-28T07:00:00Z" },
    { name: "Project", description: "bad\u0000text" },
  ])("rejects invalid or server-controlled creation fields %#", (input) => {
    expect(projectCreateInputSchema.safeParse(input).success).toBe(false);
  });
  test.each(["0001-01-01", "2028-02-29", "9999-12-31"])(
    "accepts a real calendar date %s",
    (eventDate) => {
      expect(
        projectCreateInputSchema.parse({
          name: "Event",
          type: "EVENT",
          eventDate,
        }).eventDate,
      ).toBe(eventDate);
    },
  );
  test("preserves description whitespace, nulls and explicit empty department sets", () => {
    expect(
      projectUpdateInputSchema.parse({
        description: "  Context\n",
        eventDate: null,
        departmentIds: [],
        name: undefined,
      }),
    ).toEqual({
      description: "  Context\n",
      eventDate: null,
      departmentIds: [],
    });
  });
  test.each([
    {},
    { name: undefined },
    { ownerId: null },
    { status: "ARCHIVED" },
    { name: "" },
    { departmentIds: ["one", "one"] },
    { eventDate: "2026-04-31" },
  ])("rejects empty or invalid update %#", (input) => {
    expect(projectUpdateInputSchema.safeParse(input).success).toBe(false);
  });
  test.each([
    [projectArchiveInputSchema, { archived: true }, { archived: "true" }],
    [
      projectPinInputSchema,
      { pinned: false },
      { pinned: true, userId: "another" },
    ],
  ] as const)(
    "requires explicit self-scoped boolean commands %#",
    (schema, valid, invalid) => {
      expect(schema.safeParse(valid).success).toBe(true);
      expect(schema.safeParse(invalid).success).toBe(false);
      expect(schema.safeParse({}).success).toBe(false);
    },
  );
  test("supports project filters and no other controls", () => {
    expect(projectListInputSchema.parse({})).toEqual({ mine: false });
    expect(
      projectListInputSchema.parse({
        departmentId: " technology ",
        mine: true,
        type: "EVENT",
      }),
    ).toEqual({ departmentId: "technology", mine: true, type: "EVENT" });
    expect(projectListInputSchema.safeParse({ mine: "true" }).success).toBe(
      false,
    );
    expect(
      projectListInputSchema.safeParse({ userId: "another" }).success,
    ).toBe(false);
    expect(
      projectTaskFiltersSchema.parse({
        ownerId: "owner",
        due: "WEEK",
        blocked: true,
      }),
    ).toEqual({ ownerId: "owner", due: "WEEK", blocked: true });
    expect(projectTaskFiltersSchema.parse({})).toEqual({ blocked: false });
    expect(projectTaskFiltersSchema.safeParse({ due: "ALL" }).success).toBe(
      false,
    );
    expect(
      projectTaskFiltersSchema.safeParse({ acceptance: "PENDING" }).success,
    ).toBe(false);
  });
});

describe("project deletion and personal pin permission", () => {
  for (const role of ["MEMBER", "MANAGER", "EXECUTIVE", "ADMIN"] as const) {
    const actor: Actor = { id: "current", role, active: true };
    test(`${role} can delete owned projects and pin personally`, () => {
      expect(can(actor, "project.delete", { ownerId: actor.id })).toBe(true);
      expect(can(actor, "project.pin")).toBe(true);
      expect(can({ ...actor, active: false }, "project.pin")).toBe(false);
    });
    test(`${role} applies the owner or management rule to deletion`, () => {
      expect(can(actor, "project.delete", { ownerId: "another" })).toBe(
        role !== "MEMBER",
      );
      expect(
        can({ ...actor, active: false }, "project.delete", {
          ownerId: actor.id,
        }),
      ).toBe(false);
      expect(can(actor, "project.delete")).toBe(false);
    });
  }
});
