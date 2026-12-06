import sharp from "sharp";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
  vi,
} from "vitest";
import { fixedClock } from "../../src/lib/clock";
import {
  getProfilePhoto,
  refreshMicrosoftProfilePhoto,
} from "../../src/server/services/profile-photos";
import {
  clock,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("profile-photos");
const { database } = fixtures;
const appToken = "fixture-graph-token";
const day = 24 * 60 * 60 * 1000;
const almostTomorrow = fixedClock(new Date(instant.getTime() + day - 1));
const tomorrow = fixedClock(new Date(instant.getTime() + day));
let actors: TaskActors;

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(fixtures.cleanup);
afterAll(fixtures.dispose);

async function picture() {
  const image = await sharp({
    create: { width: 36, height: 60, channels: 3, background: "#5787a6" },
  })
    .jpeg()
    .toBuffer();
  return new Response(new Uint8Array(image));
}

test("refreshes positive and missing-photo cache entries only after 24 hours", async () => {
  const userId = actors.owner.id;
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(await picture())
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(await picture());

  await refreshMicrosoftProfilePhoto(
    database,
    userId,
    appToken,
    clock,
    fetcher,
  );
  await refreshMicrosoftProfilePhoto(
    database,
    userId,
    appToken,
    almostTomorrow,
    fetcher,
  );
  expect(fetcher).toHaveBeenCalledTimes(1);
  const photo = await getProfilePhoto(database, actors.outsider, userId);
  expect(photo?.byteLength).toBeGreaterThan(0);

  await refreshMicrosoftProfilePhoto(
    database,
    userId,
    appToken,
    tomorrow,
    fetcher,
  );
  const negative = await database.userProfilePhoto.findUnique({
    where: { userId },
  });
  expect(negative).toEqual({ userId, photo: null, checkedAt: tomorrow.now() });
  expect(await getProfilePhoto(database, actors.owner, userId)).toBeNull();
  await refreshMicrosoftProfilePhoto(
    database,
    userId,
    appToken,
    fixedClock(new Date(instant.getTime() + day * 2 - 1)),
    fetcher,
  );
  expect(fetcher).toHaveBeenCalledTimes(2);
  await refreshMicrosoftProfilePhoto(
    database,
    userId,
    appToken,
    fixedClock(new Date(instant.getTime() + day * 2)),
    fetcher,
  );
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(await getProfilePhoto(database, actors.owner, userId)).toEqual(photo);
});

test("retains stale good data and keeps retrying on fresh sign-ins after failed fetches", async () => {
  const userId = actors.owner.id;
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(await picture())
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockRejectedValueOnce(new DOMException("Timed out", "TimeoutError"));

  await refreshMicrosoftProfilePhoto(
    database,
    userId,
    appToken,
    clock,
    fetcher,
  );
  const original = await database.userProfilePhoto.findUnique({
    where: { userId },
  });
  await refreshMicrosoftProfilePhoto(
    database,
    userId,
    appToken,
    tomorrow,
    fetcher,
  );
  await refreshMicrosoftProfilePhoto(
    database,
    userId,
    appToken,
    tomorrow,
    fetcher,
  );

  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(
    await database.userProfilePhoto.findUnique({ where: { userId } }),
  ).toEqual(original);
});

test("rechecks current Team access and Microsoft profile eligibility on photo reads", async () => {
  const userId = actors.owner.id;
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(await picture());
  await refreshMicrosoftProfilePhoto(
    database,
    userId,
    appToken,
    clock,
    fetcher,
  );
  await expect(getProfilePhoto(database, null, userId)).rejects.toMatchObject({
    code: "UNAUTHENTICATED",
  });
  const viewer = actors.outsider;
  await database.user.update({
    where: { id: viewer.id },
    data: { active: false },
  });
  await expect(getProfilePhoto(database, viewer, userId)).rejects.toMatchObject(
    {
      code: "FORBIDDEN",
    },
  );

  await database.user.update({
    where: { id: userId },
    data: { active: false },
  });
  expect(await getProfilePhoto(database, actors.manager, userId)).toBeNull();
  await refreshMicrosoftProfilePhoto(
    database,
    userId,
    appToken,
    tomorrow,
    fetcher,
  );
  await database.user.update({
    where: { id: userId },
    data: { active: true, microsoftOid: null },
  });
  expect(await getProfilePhoto(database, actors.manager, userId)).toBeNull();
  await refreshMicrosoftProfilePhoto(
    database,
    userId,
    appToken,
    tomorrow,
    fetcher,
  );
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test("does not populate the cache after a user is deactivated during Microsoft fetch", async () => {
  const userId = actors.owner.id;
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => {
    await database.user.update({
      where: { id: userId },
      data: { active: false },
    });
    return picture();
  });
  await refreshMicrosoftProfilePhoto(
    database,
    userId,
    appToken,
    clock,
    fetcher,
  );

  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(
    await database.userProfilePhoto.findUnique({ where: { userId } }),
  ).toBeNull();
});

test("a slower refresh cannot replace a fresh result from a concurrent sign-in", async () => {
  const userId = actors.owner.id;
  const later = fixedClock(new Date(instant.getTime() + 1));
  const fast = vi
    .fn<typeof fetch>()
    .mockResolvedValue(new Response(null, { status: 404 }));
  const slow = vi.fn<typeof fetch>().mockImplementation(async () => {
    await refreshMicrosoftProfilePhoto(database, userId, appToken, later, fast);
    return picture();
  });
  await refreshMicrosoftProfilePhoto(database, userId, appToken, clock, slow);

  expect(
    await database.userProfilePhoto.findUnique({ where: { userId } }),
  ).toEqual({
    userId,
    photo: null,
    checkedAt: later.now(),
  });
});
