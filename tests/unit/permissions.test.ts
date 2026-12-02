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
const createdTask: TaskResource = { ...publicTask, creatorId: currentId };
const ownCreatedTask: TaskResource = { ...ownTask, creatorId: currentId };
const ownCreatedPrivate: TaskResource = {
  ...ownCreatedTask,
  isPrivate: true,
};
const otherProject: ProjectResource = { ownerId: "project-owner" };
const ownProject: ProjectResource = { ownerId: currentId };
const self: UserTarget = { userId: currentId };
const otherPerson: UserTarget = { userId: "other-user" };

interface PermissionCase {
  readonly name: string;
  readonly action: Action;
  readonly resource?: Parameters<typeof can>[2];
  readonly allowed: readonly Role[];
}

// Expected outcomes are the product permission table, not role ranking.
const matrix: readonly PermissionCase[] = [
  {
    name: "create recurrence on a task one owns",
    action: "task.recurrence.manage",
    resource: { ...ownTask, recurrenceOwnerId: null },
    allowed: allRoles,
  },
  {
    name: "manage a recurrence one owns from a task one owns",
    action: "task.recurrence.manage",
    resource: { ...ownPrivate, recurrenceOwnerId: currentId },
    allowed: allRoles,
  },
  {
    name: "cannot manage a recurrence owned by another person",
    action: "task.recurrence.manage",
    resource: { ...ownTask, recurrenceOwnerId: "another-member" },
    allowed: [],
  },
  {
    name: "cannot manage a recurrence from a task one does not own",
    action: "task.recurrence.manage",
    resource: { ...publicTask, recurrenceOwnerId: currentId },
    allowed: [],
  },
  {
    name: "add an attachment to a visible shared task",
    action: "attachment.add",
    resource: publicTask,
    allowed: allRoles,
  },
  {
    name: "cannot add an attachment to someone else's private task",
    action: "attachment.add",
    resource: otherPrivate,
    allowed: [],
  },
  {
    name: "remove an attachment uploaded by oneself on a shared task",
    action: "attachment.remove",
    resource: { ...publicTask, uploaderId: currentId },
    allowed: allRoles,
  },
  {
    name: "remove another uploader's attachment on an owned task",
    action: "attachment.remove",
    resource: { ...ownTask, uploaderId: "someone-else" },
    allowed: allRoles,
  },
  {
    name: "remove someone else's attachment on a shared task with management authority",
    action: "attachment.remove",
    resource: { ...publicTask, uploaderId: "someone-else" },
    allowed: management,
  },
  {
    name: "cannot remove an attachment on someone else's private task",
    action: "attachment.remove",
    resource: { ...otherPrivate, uploaderId: currentId },
    allowed: [],
  },
  {
    name: "transition an unrelated public task with management authority",
    action: "task.transition",
    resource: publicTask,
    allowed: management,
  },
  {
    name: "transition an owned task",
    action: "task.transition",
    resource: ownTask,
    allowed: allRoles,
  },
  {
    name: "transition a created task",
    action: "task.transition",
    resource: createdTask,
    allowed: allRoles,
  },
  {
    name: "transition a requested task",
    action: "task.transition",
    resource: { ...publicTask, requesterId: currentId },
    allowed: allRoles,
  },
  {
    name: "review a public task as its selected reviewer without an edit relationship",
    action: "task.review",
    resource: { ...publicTask, reviewerId: currentId },
    allowed: allRoles,
  },
  {
    name: "review own private task as its selected reviewer",
    action: "task.review",
    resource: { ...ownPrivate, reviewerId: currentId },
    allowed: allRoles,
  },
  {
    name: "cannot review an owned task without being selected",
    action: "task.review",
    resource: { ...ownTask, reviewerId: "other-reviewer" },
    allowed: [],
  },
  {
    name: "cannot review a task without a reviewer",
    action: "task.review",
    resource: publicTask,
    allowed: [],
  },
  {
    name: "cannot review a task with a null reviewer",
    action: "task.review",
    resource: { ...publicTask, reviewerId: null },
    allowed: [],
  },
  {
    name: "cannot replace another selected reviewer through management authority",
    action: "task.review",
    resource: { ...publicTask, reviewerId: "other-reviewer" },
    allowed: [],
  },
  {
    name: "cannot review own private task when another reviewer is selected",
    action: "task.review",
    resource: { ...ownPrivate, reviewerId: "other-reviewer" },
    allowed: [],
  },
  {
    name: "cancel a created request",
    action: "task.cancel",
    resource: createdTask,
    allowed: allRoles,
  },
  {
    name: "cancel a requested task",
    action: "task.cancel",
    resource: { ...publicTask, requesterId: currentId },
    allowed: allRoles,
  },
  {
    name: "cancel own self-created private task",
    action: "task.cancel",
    resource: ownCreatedPrivate,
    allowed: allRoles,
  },
  {
    name: "cannot cancel through ownership alone",
    action: "task.cancel",
    resource: ownTask,
    allowed: [],
  },
  {
    name: "cannot cancel an unrelated request through management authority",
    action: "task.cancel",
    resource: publicTask,
    allowed: [],
  },
  {
    name: "create personal private draft",
    action: "task.create",
    resource: ownCreatedPrivate,
    allowed: allRoles,
  },
  {
    name: "create ordinary assignment draft",
    action: "task.create",
    resource: createdTask,
    allowed: allRoles,
  },
  {
    name: "cannot create private assignment",
    action: "task.create",
    resource: { ...createdTask, isPrivate: true },
    allowed: [],
  },
  {
    name: "cannot choose another creator",
    action: "task.create",
    resource: ownTask,
    allowed: [],
  },
  {
    name: "cannot create malformed task draft",
    action: "task.create",
    resource: { ownerId: currentId },
    allowed: [],
  },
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
    name: "change own public task owner directly only with management authority",
    action: "task.changeOwner",
    resource: ownTask,
    allowed: management,
  },
  {
    name: "cannot change own private task owner directly",
    action: "task.changeOwner",
    resource: ownPrivate,
    allowed: [],
  },
  {
    name: "cannot change own self-created private task owner directly",
    action: "task.changeOwner",
    resource: ownCreatedPrivate,
    allowed: [],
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
    name: "delete a visible task as its creator",
    action: "task.delete",
    resource: createdTask,
    allowed: allRoles,
  },
  {
    name: "delete own self-created public task",
    action: "task.delete",
    resource: ownCreatedTask,
    allowed: allRoles,
  },
  {
    name: "delete own self-created private task",
    action: "task.delete",
    resource: ownCreatedPrivate,
    allowed: allRoles,
  },
  {
    name: "cannot delete another creator's public task as owner",
    action: "task.delete",
    resource: ownTask,
    allowed: [],
  },
  {
    name: "cannot delete another creator's private task as owner",
    action: "task.delete",
    resource: ownPrivate,
    allowed: [],
  },
  {
    name: "cannot delete unrelated public task through management access",
    action: "task.delete",
    resource: publicTask,
    allowed: [],
  },
  {
    name: "cannot delete a public task as requester alone",
    action: "task.delete",
    resource: { ...publicTask, requesterId: currentId },
    allowed: [],
  },
  {
    name: "make own self-created public task private",
    action: "task.changePrivacy",
    resource: ownCreatedTask,
    allowed: allRoles,
  },
  {
    name: "explicitly share own private task even if another person created it",
    action: "task.changePrivacy",
    resource: ownPrivate,
    allowed: allRoles,
  },
  {
    name: "explicitly share own self-created private task",
    action: "task.changePrivacy",
    resource: ownCreatedPrivate,
    allowed: allRoles,
  },
  {
    name: "cannot hide a public task assigned by another creator",
    action: "task.changePrivacy",
    resource: ownTask,
    allowed: [],
  },
  {
    name: "cannot hide a public task assigned to another owner",
    action: "task.changePrivacy",
    resource: createdTask,
    allowed: [],
  },
  {
    name: "cannot change privacy as requester alone",
    action: "task.changePrivacy",
    resource: { ...publicTask, requesterId: currentId },
    allowed: [],
  },
  {
    name: "cannot change unrelated public task privacy through management access",
    action: "task.changePrivacy",
    resource: publicTask,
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
    name: "finish a weekly review",
    action: "review.finish",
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
    for (const action of [
      "task.read",
      "task.edit",
      "task.transition",
      "review.decide",
    ] as const) {
      expect(can(actor(role), action, ownPrivate)).toBe(true);
      expect(can(actor(role), action, otherPrivate)).toBe(false);
    }
  });

  test("does not let sender/reviewer relationships bypass private ownership", () => {
    for (const relationship of [
      "creatorId",
      "requesterId",
      "reviewerId",
    ] as const) {
      const resource = { ...otherPrivate, [relationship]: currentId };
      for (const action of [
        "task.read",
        "task.edit",
        "task.changeOwner",
        "task.changePrivacy",
        "task.delete",
        "task.transition",
        "task.review",
        "task.cancel",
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
      "task.changeOwner",
      "task.changePrivacy",
      "task.delete",
      "task.transition",
      "task.review",
      "task.cancel",
      "attachment.add",
      "attachment.remove",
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
  test("selected review authority does not grant edit, transition or weekly authority", () => {
    const selected = { ...publicTask, reviewerId: currentId };
    expect(can(actor("MEMBER"), "task.review", selected)).toBe(true);
    for (const action of [
      "task.edit",
      "task.transition",
      "review.decide",
    ] as const)
      expect(can(actor("MEMBER"), action, selected)).toBe(false);
  });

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
    { ...publicTask, reviewerId: undefined },
    { ...publicTask, reviewerId: "" },
    { ...publicTask, reviewerId: "   " },
    { ...publicTask, reviewerId: 42 },
    { ...publicTask, reviewerId: false },
    { ...publicTask, reviewerId: {} },
    "public-task",
  ])("rejects an incomplete or malformed task resource %#", (invalid) => {
    for (const role of allRoles) {
      for (const action of [
        "task.read",
        "task.edit",
        "task.changeOwner",
        "task.changePrivacy",
        "task.delete",
        "task.transition",
        "task.review",
        "task.cancel",
        "review.decide",
      ] as const) {
        expect(
          can(actor(role), action, invalid as unknown as TaskResource),
        ).toBe(false);
      }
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
      for (const role of allRoles) {
        for (const action of [
          "task.read",
          "task.edit",
          "task.changeOwner",
          "task.changePrivacy",
          "task.delete",
          "task.transition",
          "task.review",
          "task.cancel",
          "review.decide",
        ] as const) {
          expect(
            can(actor(role), action, incomplete as unknown as TaskResource),
          ).toBe(false);
        }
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
