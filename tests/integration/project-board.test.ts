import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import { projectBoardDtoSchema } from "../../src/lib/project-board";
import {
  getProjectBoard,
  moveProjectBoardTask,
} from "../../src/server/services/project-board";
import { getProject } from "../../src/server/services/projects";
import {
  before,
  clock,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("board");
const {
  database,
  fixtureProject,
  fixtureTask,
  activity,
  unchangedAfterRejection,
  withSetting,
} = fixtures;
let actors: TaskActors;
beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(fixtures.cleanup);
afterAll(fixtures.dispose);

test("Board projects visible accepted work without trimming List history, People or metrics", async () => {
  const { id } = await fixtureProject();
  const [
    todo,
    recentDone,
    oldDone,
    futureDone,
    dropped,
    privateTask,
    pending,
    declined,
    blocked,
  ] = await Promise.all([
    fixtureTask({ projectId: id }),
    fixtureTask({
      projectId: id,
      status: "DONE",
      completedAt: new Date("2026-10-21T21:00:00.000Z"),
    }),
    fixtureTask({
      projectId: id,
      status: "DONE",
      completedAt: new Date("2026-10-21T20:59:59.999Z"),
      ownerId: actors.reviewer.id,
    }),
    fixtureTask({
      projectId: id,
      status: "DONE",
      completedAt: new Date("2026-10-28T07:00:00.001Z"),
    }),
    fixtureTask({
      projectId: id,
      status: "DROPPED",
      droppedAt: before,
      dropReason: "Fixture reason",
    }),
    fixtureTask({ projectId: id, isPrivate: true }),
    fixtureTask({ projectId: id, acceptance: "PENDING" }),
    fixtureTask({ projectId: id, acceptance: "DECLINED" }),
    fixtureTask({
      projectId: id,
      status: "IN_PROGRESS",
      ownerId: actors.requester.id,
      dueDate: new Date("2026-10-27T00:00:00.000Z"),
      isBlocked: true,
    }),
  ]);
  const board = projectBoardDtoSchema.parse(
    await getProjectBoard(database, actors.outsider, id, {}, clock),
  );
  const list = await getProject(database, actors.outsider, id, {}, clock);
  const toIds = (tasks: readonly { id: string }[]) =>
    new Set(tasks.map((task) => task.id));
  expect(board.actorId).toBe(actors.outsider.id);
  expect(board.now).toBe(instant.toISOString());
  expect(toIds(board.project.tasks)).toEqual(
    new Set([todo.id, recentDone.id, blocked.id]),
  );
  expect(toIds(list.tasks)).toEqual(
    new Set([
      todo.id,
      recentDone.id,
      oldDone.id,
      futureDone.id,
      dropped.id,
      blocked.id,
    ]),
  );
  expect(board.project.metrics).toEqual(list.metrics);
  expect(board.project.people).toEqual(list.people);
  expect(
    board.project.people.some(
      ({ id: personId }) => personId === actors.reviewer.id,
    ),
  ).toBe(true);
  expect(
    board.moves.every(({ destinations }) => destinations.length === 0),
  ).toBe(true);
  const filtered = await getProjectBoard(
    database,
    actors.owner,
    id,
    { ownerId: actors.requester.id, due: "OVERDUE", blocked: true },
    clock,
  );
  expect(toIds(filtered.project.tasks)).toEqual(new Set([blocked.id]));
  const own = await getProjectBoard(database, actors.owner, id, {}, clock);
  expect(toIds(own.project.tasks)).toEqual(
    new Set([todo.id, recentDone.id, blocked.id, privateTask.id]),
  );
  expect(toIds(own.project.tasks).has(pending.id)).toBe(false);
  expect(toIds(own.project.tasks).has(declined.id)).toBe(false);
});

test("Board moves honor WIP, retain status audits and reject a stale drop on archived projects", async () => {
  const { id } = await fixtureProject("ARCHIVED");
  const task = await fixtureTask({ projectId: id });
  const move = {
    taskId: task.id,
    from: "TODO",
    to: "IN_PROGRESS",
    command: { action: "START" },
  };
  await withSetting("wip.softLimit", 0, async () => {
    await unchangedAfterRejection(
      task,
      () => moveProjectBoardTask(database, actors.owner, id, move, clock),
      "WIP_LIMIT",
    );
    const started = await moveProjectBoardTask(
      database,
      actors.owner,
      id,
      { ...move, command: { action: "START", startAnyway: true } },
      clock,
    );
    expect(started.status).toBe("IN_PROGRESS");
    expect(started.startedAt).toEqual(instant);
    expect(started.lastActivityAt).toEqual(instant);
    expect(await activity(task.id)).toMatchObject([
      {
        type: "STATUS_CHANGED",
        actorId: actors.owner.id,
        projectId: id,
        data: { from: "TODO", to: "IN_PROGRESS", action: "START" },
      },
    ]);
    await unchangedAfterRejection(
      started,
      () => moveProjectBoardTask(database, actors.owner, id, move, clock),
      "CONFLICT",
    );
  });
});

test("Board derives and enforces review moves for the assigned reviewer only", async () => {
  const { id } = await fixtureProject();
  const task = await fixtureTask({
    projectId: id,
    status: "IN_REVIEW",
    reviewerId: actors.reviewer.id,
    startedAt: before,
  });
  const [forManager, forReviewer] = await Promise.all([
    getProjectBoard(database, actors.manager, id, {}, clock),
    getProjectBoard(database, actors.reviewer, id, {}, clock),
  ]);
  expect(forManager.moves).toEqual([{ taskId: task.id, destinations: [] }]);
  expect(forReviewer.moves).toEqual([
    { taskId: task.id, destinations: ["IN_PROGRESS", "DONE"] },
  ]);
  const decision = {
    taskId: task.id,
    from: "IN_REVIEW",
    to: "IN_PROGRESS",
    command: { action: "RETURN", comment: "Please update the brief." },
  };
  await unchangedAfterRejection(
    task,
    () => moveProjectBoardTask(database, actors.manager, id, decision, clock),
    "FORBIDDEN",
  );
  const returned = await moveProjectBoardTask(
    database,
    actors.reviewer,
    id,
    decision,
    clock,
  );
  expect(returned.status).toBe("IN_PROGRESS");
  expect(returned.startedAt).toEqual(before);
  const comment = await database.comment.findFirst({
    where: { taskId: task.id },
  });
  expect(comment).toMatchObject({
    authorId: actors.reviewer.id,
    body: decision.command.comment,
    createdAt: instant,
  });
  expect(new Set((await activity(task.id)).map(({ type }) => type))).toEqual(
    new Set(["STATUS_CHANGED", "COMMENTED"]),
  );
});

test("Board commands hide private, unaccepted and cross-project task identities", async () => {
  const { id } = await fixtureProject();
  const other = await fixtureProject();
  const tasks = await Promise.all([
    fixtureTask({ projectId: id, isPrivate: true }),
    fixtureTask({ projectId: id, acceptance: "PENDING" }),
    fixtureTask({ projectId: other.id }),
  ]);
  for (const task of tasks)
    await unchangedAfterRejection(
      task,
      () =>
        moveProjectBoardTask(
          database,
          actors.manager,
          id,
          {
            taskId: task.id,
            from: "TODO",
            to: "DONE",
            command: { action: "COMPLETE" },
          },
          clock,
        ),
      "NOT_FOUND",
    );
  await expect(
    moveProjectBoardTask(
      database,
      actors.manager,
      id,
      {
        taskId: "missing",
        from: "TODO",
        to: "DONE",
        command: { action: "COMPLETE" },
      },
      clock,
    ),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
});
