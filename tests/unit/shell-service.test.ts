import { describe, expect, test, vi } from "vitest";
import type { Actor } from "../../src/server/auth/permissions";
import {
  readProjectHeading,
  readShellData,
  type ShellDatabase,
} from "../../src/server/services/shell";

const actor: Actor = { id: "shell-self", role: "MEMBER", active: true };
function fixture() {
  const count = vi.fn().mockResolvedValue(2);
  const findMany = vi
    .fn()
    .mockResolvedValue([{ project: { id: "project-one", name: "Gala" } }]);
  const database = {
    task: { count },
    projectPin: { findMany },
    project: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ id: "project-one", name: "Gala" }),
    },
  } as unknown as ShellDatabase;
  return { database, count, findMany };
}
describe("read-only shell summaries", () => {
  test("an active project heading needs no pin and reads no task data", async () => {
    const { database, count, findMany } = fixture();
    expect(await readProjectHeading(database, actor, "project-one")).toEqual({
      id: "project-one",
      name: "Gala",
    });
    expect(count).not.toHaveBeenCalled();
    expect(findMany).not.toHaveBeenCalled();
  });
  test("an empty project identifier returns no heading", async () => {
    const { database } = fixture();
    expect(await readProjectHeading(database, actor, " ")).toBeNull();
  });
  test("scopes pending counts to the owner and composes the privacy filter with AND", async () => {
    const { database, count, findMany } = fixture();
    await expect(readShellData(database, actor)).resolves.toEqual({
      pendingInboxCount: 2,
      pinnedProjects: [{ id: "project-one", name: "Gala" }],
    });
    expect(count).toHaveBeenCalledWith({
      where: {
        AND: [
          {
            OR: [{ isPrivate: false }, { isPrivate: true, ownerId: actor.id }],
          },
          { ownerId: actor.id, acceptance: "PENDING", status: "TODO" },
        ],
      },
    });
    expect(findMany).toHaveBeenCalledWith({
      where: { userId: actor.id, project: { status: "ACTIVE" } },
      select: { project: { select: { id: true, name: true } } },
      orderBy: [{ project: { name: "asc" } }, { projectId: "asc" }],
    });
  });
  test.each([
    null,
    undefined,
    { ...actor, active: false },
    { ...actor, id: "" },
    { ...actor, role: "INVALID" } as unknown as Actor,
  ])(
    "denies invalid actors without reading counts or project names %#",
    async (current) => {
      const { database, count, findMany } = fixture();
      await expect(readShellData(database, current)).rejects.toThrow(
        "FORBIDDEN",
      );
      await expect(
        readProjectHeading(database, current, "project-one"),
      ).rejects.toThrow("FORBIDDEN");
      expect(count).not.toHaveBeenCalled();
      expect(findMany).not.toHaveBeenCalled();
    },
  );
});
