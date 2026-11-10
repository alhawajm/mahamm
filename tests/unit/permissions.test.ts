import { describe, expect, test } from "vitest";

import {
  can,
  visibleTasksWhere,
  type Action,
  type Actor,
  type ProjectResource,
  type TaskResource,
  type UserTarget,
} from "../../src/server/auth/permissions";
import type { Role } from "../../src/generated/prisma/client";

const allRoles = ["MEMBER", "MANAGER", "EXECUTIVE", "ADMIN"] as const;
const management: readonly Role[] = ["MANAGER", "EXECUTIVE", "ADMIN"];
const currentId = "current-user";

function actor(role: Role): Actor {
  return { id: currentId, role, active: true };
}

const publicTask: TaskResource = {
  id: "public-task",
  ownerId: "task-owner",
  creatorId: "task-creator",
  requesterId: "task-requester",
  isPrivate: false,
};
const ownTask: TaskResource = { ...publicTask, ownerId: currentId };
const ownPrivate: TaskResource = { ...ownTask, isPrivate: true };
const otherPrivate: TaskResource = { ...publicTask, isPrivate: true };
const otherProject: ProjectResource = { ownerId: "project-owner" };
const ownProject: ProjectResource = { ownerId: currentId };
const self: UserTarget = { userId: currentId };
const otherPerson: UserTarget = { userId: "other-user" };

interface PermissionCase {
  readonly name: string;
  readonly action: Action;
  readonly resource?: TaskResource | ProjectResource | UserTarget;
  readonly allowed: readonly Role[];
}

// Expected outcomes are the product permission table, not role ranking.
const matrix: readonly PermissionCase[] = [
  {
    name: "update own language and theme",
    action: "preferences.update",
    resource: self,
    allowed: allRoles,
  },
  {
    name: "cannot update another person's preferences",
    action: "preferences.update",
    resource: otherPerson,
    allowed: [],
  },
  {
    name: "change public task owner directly",
    action: "task.changeOwner",
    resource: publicTask,
    allowed: management,
  },
  {
    name: "change own private task owner directly",
    action: "task.changeOwner",
    resource: ownPrivate,
    allowed: management,
  },
  {
    name: "cannot change another private owner",
    action: "task.changeOwner",
    resource: otherPrivate,
    allowed: [],
  },
  {
    name: "cannot change owner without a resource",
    action: "task.changeOwner",
    allowed: [],
  },
  {
    name: "read public task",
    action: "task.read",
    resource: publicTask,
    allowed: allRoles,
  },
  { name: "read projects", action: "project.read", allowed: allRoles },
  {
    name: "read own private task",
    action: "task.read",
    resource: ownPrivate,
    allowed: allRoles,
  },
  {
    name: "read another private task",
    action: "task.read",
    resource: otherPrivate,
    allowed: [],
  },
  {
    name: "create task/request via inbox",
    action: "task.create",
    allowed: allRoles,
  },
  {
    name: "edit unrelated public task",
    action: "task.edit",
    resource: publicTask,
    allowed: management,
  },
  {
    name: "edit own task",
    action: "task.edit",
    resource: ownTask,
    allowed: allRoles,
  },
  { name: "create project", action: "project.create", allowed: allRoles },
  {
    name: "edit another project",
    action: "project.edit",
    resource: otherProject,
    allowed: management,
  },
  {
    name: "archive another project",
    action: "project.archive",
    resource: otherProject,
    allowed: management,
  },
  {
    name: "edit own project",
    action: "project.edit",
    resource: ownProject,
    allowed: allRoles,
  },
  {
    name: "archive own project",
    action: "project.archive",
    resource: ownProject,
    allowed: allRoles,
  },
  { name: "read team work", action: "team.read", allowed: allRoles },
  {
    name: "read own overdue/blocked counts",
    action: "team.counts.read",
    resource: self,
    allowed: allRoles,
  },
  {
    name: "read another person's overdue/blocked counts",
    action: "team.counts.read",
    resource: otherPerson,
    allowed: management,
  },
  { name: "read overview", action: "overview.read", allowed: management },
  {
    name: "read own stats",
    action: "stats.read",
    resource: self,
    allowed: allRoles,
  },
  {
    name: "read another person's stats",
    action: "stats.read",
    resource: otherPerson,
    allowed: management,
  },
  {
    name: "make weekly decision on own task",
    action: "review.decide",
    resource: ownTask,
    allowed: allRoles,
  },
  {
    name: "make weekly decision on another task",
    action: "review.decide",
    resource: publicTask,
    allowed: management,
  },
  {
    name: "edit templates",
    action: "template.edit",
    allowed: ["MANAGER", "ADMIN"],
  },
  {
    name: "manage users/roles/holidays/thresholds/system",
    action: "admin.manage",
    allowed: ["ADMIN"],
  },
];

describe.each(allRoles)("permission table for %s", (role) => {
  test.each(matrix)("$name", ({ action, resource, allowed }) => {
    expect(can(actor(role), action, resource)).toBe(allowed.includes(role));
  });

  test("allows owner-only private task operations", () => {
    for (const action of ["task.read", "task.edit", "review.decide"] as const) {
      expect(can(actor(role), action, ownPrivate)).toBe(true);
      expect(can(actor(role), action, otherPrivate)).toBe(false);
    }
  });

  test("does not let creator/requester relationships bypass private ownership", () => {
    for (const relationship of ["creatorId", "requesterId"] as const) {
      const resource = { ...otherPrivate, [relationship]: currentId };
      for (const action of [
        "task.read",
        "task.edit",
        "task.changeOwner",
        "review.decide",
      ] as const) {
        expect(can(actor(role), action, resource)).toBe(false);
      }
    }
  });

  test("denies every action to an inactive actor", () => {
    for (const { action, resource } of matrix) {
      expect(can({ ...actor(role), active: false }, action, resource)).toBe(
        false,
      );
    }
    expect(visibleTasksWhere({ ...actor(role), active: false })).toEqual({
      id: { in: [] },
    });
  });

  test("requires the appropriate resource even for elevated roles", () => {
    for (const action of [
      "task.read",
      "task.edit",
      "project.edit",
      "project.archive",
      "team.counts.read",
      "stats.read",
      "preferences.update",
      "review.decide",
    ] as const) {
      expect(can(actor(role), action)).toBe(false);
    }
  });
});

describe("member relationships", () => {
  test.each(["ownerId", "creatorId", "requesterId"] as const)(
    "allows editing through the independent %s relationship",
    (relationship) => {
      expect(
        can(actor("MEMBER"), "task.edit", {
          ...publicTask,
          [relationship]: currentId,
        }),
      ).toBe(true);
    },
  );

  test("does not treat creator/requester edit access as weekly decision authority", () => {
    expect(
      can(actor("MEMBER"), "review.decide", {
        ...publicTask,
        creatorId: currentId,
      }),
    ).toBe(false);
    expect(
      can(actor("MEMBER"), "review.decide", {
        ...publicTask,
        requesterId: currentId,
      }),
    ).toBe(false);
  });
});

describe("deny-by-default boundaries", () => {
  const invalidActors: readonly (Actor | null | undefined)[] = [
    null,
    undefined,
    { ...actor("ADMIN"), id: "" },
    { ...actor("ADMIN"), id: "   " },
    { ...actor("ADMIN"), role: "SUPERADMIN" } as unknown as Actor,
    { ...actor("ADMIN"), id: 42 } as unknown as Actor,
    { ...actor("ADMIN"), active: "true" } as unknown as Actor,
    "current-user" as unknown as Actor,
  ];

  test.each(invalidActors)("denies malformed/missing actor %#", (invalid) => {
    for (const { action, resource } of matrix) {
      expect(can(invalid, action, resource)).toBe(false);
    }
    expect(visibleTasksWhere(invalid)).toEqual({ id: { in: [] } });
  });

  test.each(["", "task.unknown", "admin.unknown", "toString", "__proto__"])(
    "denies unknown action %j",
    (action) => {
      expect(can(actor("ADMIN"), action as Action, ownPrivate)).toBe(false);
    },
  );

  test.each([
    null,
    {},
    { ...publicTask, id: "" },
    { ...publicTask, ownerId: "" },
    { ...publicTask, creatorId: "" },
    { ...publicTask, requesterId: "" },
    { ...publicTask, isPrivate: undefined },
    { ...publicTask, isPrivate: "false" },
    "public-task",
  ])("rejects an incomplete or malformed task resource %#", (invalid) => {
    for (const action of ["task.read", "task.edit", "review.decide"] as const) {
      expect(
        can(actor("ADMIN"), action, invalid as unknown as TaskResource),
      ).toBe(false);
    }
  });

  test.each([
    "id",
    "ownerId",
    "creatorId",
    "requesterId",
    "isPrivate",
  ] as const)(
    "requires the task resource field %s even for an administrator",
    (field) => {
      const incomplete: Record<string, unknown> = { ...publicTask };
      delete incomplete[field];
      for (const action of [
        "task.read",
        "task.edit",
        "review.decide",
      ] as const) {
        expect(
          can(actor("ADMIN"), action, incomplete as unknown as TaskResource),
        ).toBe(false);
      }
    },
  );

  test.each([null, {}, { ownerId: "" }, { userId: currentId }, "project"])(
    "rejects a malformed project resource %#",
    (invalid) => {
      expect(
        can(
          actor("ADMIN"),
          "project.edit",
          invalid as unknown as ProjectResource,
        ),
      ).toBe(false);
      expect(
        can(
          actor("ADMIN"),
          "project.archive",
          invalid as unknown as ProjectResource,
        ),
      ).toBe(false);
    },
  );

  test.each([null, {}, { userId: "" }, { ownerId: currentId }, "person"])(
    "rejects a malformed target-user resource %#",
    (invalid) => {
      expect(
        can(
          actor("ADMIN"),
          "team.counts.read",
          invalid as unknown as UserTarget,
        ),
      ).toBe(false);
      expect(
        can(actor("ADMIN"), "stats.read", invalid as unknown as UserTarget),
      ).toBe(false);
      expect(
        can(
          actor("ADMIN"),
          "preferences.update",
          invalid as unknown as UserTarget,
        ),
      ).toBe(false);
    },
  );

  test("does not mutate trusted actors/resources", () => {
    const current = Object.freeze(actor("MEMBER"));
    const resource = Object.freeze({ ...publicTask, creatorId: currentId });
    expect(can(current, "task.edit", resource)).toBe(true);
    expect(resource).toEqual({ ...publicTask, creatorId: currentId });
    expect(current).toEqual(actor("MEMBER"));
  });

  test("returns independent privacy filters without mutating the actor", () => {
    const current = Object.freeze(actor("ADMIN"));
    const first = visibleTasksWhere(current);
    const second = visibleTasksWhere(current);
    expect(first).not.toBe(second);
    expect(current).toEqual(actor("ADMIN"));
  });
});
