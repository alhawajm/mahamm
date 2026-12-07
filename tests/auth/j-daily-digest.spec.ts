import {
  expect,
  test,
  type APIResponse,
  type Request,
  type Route,
} from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS, SEED_REFERENCE_ISO } from "../../prisma/seed-data";
import {
  dailyDigestActorHeader,
  digestContentSchema,
} from "../../src/lib/digest";
import {
  dailyDigestNotificationHref,
  dailyDigestNotificationKeyPrefix,
} from "../../src/lib/notifications";
import { reminderDetailsHeader } from "../../src/lib/reminders";
import {
  addCalendarDays,
  calendarDateToStorage,
  deadlineInstant,
  todayInBusinessTz,
} from "../../src/lib/time";
import {
  browserTaskDatabase,
  fixtureOrigin,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

const database = browserTaskDatabase("P1-11 in-app daily digest");
const recipient = "huda";
const recipientId = SEED_IDS.users[recipient];
const senderId = SEED_IDS.users.layla;
const digestPath = "/api/my-day/digest";
const instant = new Date(SEED_REFERENCE_ISO);
const today = todayInBusinessTz(instant);
const previousWorkday = deadlineInstant(addCalendarDays(today, -1), "10:00");
const clockHeader = { "x-mahamm-test-now": SEED_REFERENCE_ISO };
const digestHeaders = { ...clockHeader, [dailyDigestActorHeader]: recipientId };
const ownedTask = {
  ownerId: recipientId,
  creatorId: recipientId,
  requesterId: recipientId,
  dueDate: calendarDateToStorage(today),
  dueTime: "10:15",
  createdAt: instant,
  lastActivityAt: instant,
};

async function expectDigestError(
  response: APIResponse,
  status: number,
  code: string,
) {
  expect(response.status()).toBe(status);
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect(await response.json()).toMatchObject({ error: { code } });
}

test.describe("P1-11 in-app daily digest", () => {
  test.beforeAll(async () => {
    await seedDatabase(database);
  });

  test.afterAll(async () => {
    await database.$disconnect();
  });

  test("digest responses are private to the current authenticated account", async ({
    request,
  }) => {
    await expectDigestError(
      await request.get(digestPath, { headers: digestHeaders }),
      401,
      "UNAUTHENTICATED",
    );

    await signInTaskPersona(request, recipient);
    await expectDigestError(
      await request.get(digestPath, { headers: clockHeader }),
      403,
      "FORBIDDEN",
    );
    await expectDigestError(
      await request.get(digestPath, {
        headers: { ...clockHeader, [dailyDigestActorHeader]: senderId },
      }),
      403,
      "FORBIDDEN",
    );
    await expectDigestError(
      await request.get(
        `${digestPath}?actorId=${encodeURIComponent(senderId)}`,
        {
          headers: digestHeaders,
        },
      ),
      400,
      "INVALID_INPUT",
    );
  });

  for (const variant of [
    { locale: "en", theme: "LIGHT", width: 1440, height: 1000, copy: en },
    { locale: "ar", theme: "DARK", width: 375, height: 844, copy: ar },
  ] as const) {
    const { locale, theme, width, height, copy } = variant;

    test(`${locale}: My Day and the notification tray open the daily digest`, async ({
      context,
      page,
    }) => {
      const originalProfile = await database.user.findUniqueOrThrow({
        where: { id: recipientId },
        select: { locale: true, theme: true, updatedAt: true },
      });
      const {
        pending,
        waitingRequest,
        waitingReview,
        accepted,
        personal,
        changingVisibility,
        notice,
      } = await database.$transaction(async (transaction) => {
        await transaction.user.update({
          where: { id: recipientId },
          data: { locale, theme },
        });
        const pending = await transaction.task.create({
          data: {
            title: "Confirm the workshop schedule",
            acceptance: "PENDING",
            ownerId: recipientId,
            creatorId: senderId,
            requesterId: senderId,
            createdAt: instant,
            lastActivityAt: instant,
          },
          select: { id: true, title: true },
        });
        const waitingRequest = await transaction.task.create({
          data: {
            acceptance: "PENDING",
            title: "Confirm the venue booking",
            ownerId: recipientId,
            creatorId: senderId,
            requesterId: senderId,
            createdAt: previousWorkday,
            lastActivityAt: previousWorkday,
          },
          select: { id: true, title: true },
        });
        const waitingReview = await transaction.task.create({
          data: {
            ...ownedTask,
            title: "Review the venue checklist",
            ownerId: senderId,
            creatorId: senderId,
            requesterId: senderId,
            reviewerId: recipientId,
            status: "IN_REVIEW",
            createdAt: previousWorkday,
            lastActivityAt: previousWorkday,
          },
          select: { id: true, title: true },
        });
        const accepted = await transaction.task.create({
          data: { ...ownedTask, title: "Share the agenda" },
          select: { id: true, title: true },
        });
        const personal = await transaction.task.create({
          data: {
            ...ownedTask,
            title: "Personal digest test task",
            isPrivate: true,
          },
          select: { id: true, title: true },
        });
        const changingVisibility = await transaction.task.create({
          data: { ...ownedTask, title: "Review the planning notes" },
          select: { id: true, title: true },
        });
        const notice = await transaction.notification.create({
          data: {
            type: "DAILY_DIGEST",
            userId: recipientId,
            dedupeKey: `${dailyDigestNotificationKeyPrefix}${recipientId}:${today}`,
            createdAt: instant,
          },
          select: { id: true },
        });
        return {
          pending,
          waitingRequest,
          waitingReview,
          accepted,
          personal,
          changingVisibility,
          notice,
        };
      });

      try {
        await signInTaskPersona(page.request, recipient);
        await page.setViewportSize({ width, height });
        await page.setExtraHTTPHeaders(clockHeader);
        await page.clock.setFixedTime(instant);
        const [, , home] = await Promise.all([
          page.waitForResponse(
            (response) =>
              new URL(response.url()).pathname ===
                "/api/notifications/unread" && response.ok(),
          ),
          page.waitForResponse(
            (response) =>
              new URL(response.url()).pathname === "/api/my-day" &&
              response.ok(),
          ),
          page.goto("/", { waitUntil: "domcontentloaded" }),
        ]);
        expect(home?.status()).toBe(200);
        const html = page.locator("html");
        await expect(html).toHaveAttribute("lang", locale);
        await expect(html).toHaveAttribute(
          "dir",
          locale === "ar" ? "rtl" : "ltr",
        );
        await expect(html).toHaveAttribute("data-theme", theme.toLowerCase());

        const digest = page.locator("#daily-digest");
        const toggle = digest.getByRole("button", {
          name: copy.DailyDigest.title,
          exact: true,
        });
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        await expect(digest.getByRole("link")).toHaveCount(0);
        const bounds = await toggle.boundingBox();
        expect(bounds?.height).toBeGreaterThanOrEqual(44);

        const digestResponse = page.waitForResponse(
          (response) => new URL(response.url()).pathname === digestPath,
        );
        const releaseAsset = Promise.withResolvers<void>();
        const isAppScript = (url: URL) =>
          url.origin === fixtureOrigin &&
          url.pathname.startsWith("/_next/static/") &&
          url.pathname.endsWith(".js");
        let failAsset = locale === "en";
        const holdAsset = async (route: Route) => {
          await releaseAsset.promise;
          if (failAsset) await route.abort();
          else await route.continue();
        };
        let requestedDigest = false;
        const noteDigestRequest = (request: Request) => {
          if (new URL(request.url()).pathname === digestPath)
            requestedDigest = true;
        };
        page.on("request", noteDigestRequest);
        await page.route(isAppScript, holdAsset);
        try {
          await context.setOffline(true);
          if (locale === "en") {
            await toggle.focus();
            await page.keyboard.press("Space");
          } else {
            await toggle.click();
          }
          await expect(toggle).toHaveAttribute("aria-expanded", "true");
          await expect(digest.getByRole("status")).toHaveText(
            copy.DailyDigest.offline,
          );
          expect(requestedDigest).toBe(false);

          const waitingAsset = page.waitForRequest(
            (request) => isAppScript(new URL(request.url())),
            { timeout: 20_000 },
          );
          await context.setOffline(false);
          await waitingAsset;
          await expect(
            digest.getByLabel(copy.DailyDigest.loading),
          ).toBeVisible();
          expect(requestedDigest).toBe(false);
          releaseAsset.resolve();

          if (failAsset) {
            await expect(digest.getByRole("alert")).toHaveText(
              copy.DailyDigest.unavailable,
            );
            expect(requestedDigest).toBe(false);
            failAsset = false;
            const retry = digest.getByRole("button", {
              name: copy.DailyDigest.retry,
              exact: true,
            });
            await retry.focus();
            await page.keyboard.press("Enter");
            await expect(toggle).toBeFocused();
          }
        } finally {
          releaseAsset.resolve();
          await context.setOffline(false);
          page.off("request", noteDigestRequest);
          await page.unroute(isAppScript, holdAsset);
        }
        const response = await digestResponse;
        expect(response.status()).toBe(200);
        expect(response.headers()["cache-control"]).toContain("no-store");
        expect(response.request().headers()[dailyDigestActorHeader]).toBe(
          recipientId,
        );
        expect(response.request().headers()[reminderDetailsHeader]).toBe("1");
        const content = digestContentSchema.parse(await response.json());
        expect(content.date).toBe(today);
        expect(
          content.sections.find((section) => section.kind === "requests")
            ?.items,
        ).toContainEqual(pending);
        expect(
          content.sections.find((section) => section.kind === "requests")
            ?.items,
        ).toContainEqual({ ...waitingRequest, waitingWorkingDays: 1 });
        expect(
          content.sections.find((section) => section.kind === "review")?.items,
        ).toContainEqual({ ...waitingReview, waitingWorkingDays: 1 });
        if (locale === "en") {
          const legacy = await page.request.get(digestPath, {
            headers: digestHeaders,
          });
          expect(legacy.status()).toBe(200);
          expect(legacy.headers()["cache-control"]).toContain("no-store");
          const rows = digestContentSchema
            .parse(await legacy.json())
            .sections.flatMap(({ items }) => items);
          expect(rows).toContainEqual(waitingRequest);
          expect(rows).toContainEqual(waitingReview);
          expect(rows.every((row) => !("waitingWorkingDays" in row))).toBe(
            true,
          );
        }
        expect(
          content.sections.find((section) => section.kind === "today")?.items,
        ).toContainEqual(accepted);
        expect(
          content.sections.some((section) =>
            section.items.some((item) => item.id === personal.id),
          ),
        ).toBe(false);

        const pendingLink = digest.getByRole("link", {
          name: pending.title,
          exact: true,
        });
        const acceptedLink = digest.getByRole("link", {
          name: accepted.title,
          exact: true,
        });
        const inboxPath = `/inbox?tab=received&task=${encodeURIComponent(pending.id)}`;
        const taskPath = `/tasks/${encodeURIComponent(accepted.id)}`;
        await expect(toggle).toHaveAttribute("aria-expanded", "true");
        await expect(pendingLink).toHaveAttribute("href", inboxPath);
        await expect(pendingLink).not.toHaveAttribute("aria-describedby", /.+/);
        const waitingLabel =
          locale === "ar"
            ? "قيد الانتظار منذ يوم عمل"
            : "Waiting for 1 workday";
        for (const { title } of [waitingRequest, waitingReview]) {
          const link = digest.getByRole("link", { name: title, exact: true });
          await expect(link).toHaveCount(1);
          await expect(link).toHaveAccessibleDescription(waitingLabel);
        }
        await expect(acceptedLink).toHaveAttribute("href", taskPath);
        await expect(
          digest.getByText(personal.title, { exact: true }),
        ).toHaveCount(0);
        const changingTitle = digest.getByText(changingVisibility.title, {
          exact: true,
        });
        await expect(changingTitle).toBeVisible();
        await toggle.click();
        await expect(toggle).toHaveAttribute("aria-expanded", "false");

        await database.task.update({
          where: { id: changingVisibility.id },
          data: { isPrivate: true },
        });
        const releaseDigest = Promise.withResolvers<void>();
        const digestRoute = `**${digestPath}`;
        const holdDigest = async (route: Route) => {
          await releaseDigest.promise;
          await route.continue();
        };
        await page.route(digestRoute, holdDigest);
        try {
          await Promise.all([
            page.waitForRequest(digestRoute, { timeout: 15_000 }),
            toggle.click(),
          ]);
          await expect(toggle).toHaveAttribute("aria-expanded", "true");
          await expect(changingTitle).toHaveCount(0);
          await expect(
            digest.getByLabel(copy.DailyDigest.loading),
          ).toBeVisible();
          const refreshResponse = page.waitForResponse(digestRoute, {
            timeout: 15_000,
          });
          releaseDigest.resolve();
          expect((await refreshResponse).status()).toBe(200);
          await expect(pendingLink).toBeVisible();
          await expect(changingTitle).toHaveCount(0);
        } finally {
          releaseDigest.resolve();
          await page.unroute(digestRoute, holdDigest);
        }

        if (locale === "ar") {
          await toggle.click();
          await expect(toggle).toHaveAttribute("aria-expanded", "false");
        } else {
          await expect(page).toHaveURL(
            new URL("/?digest=open", fixtureOrigin).href,
          );
        }

        async function followDigestNotice() {
          await page.locator("[data-notifications-trigger]").click();
          const tray = page.getByRole("dialog", {
            name: copy.Notifications.title,
            exact: true,
          });
          const noticeLink = tray.locator(`#notification-${notice.id}`);
          await expect(noticeLink).toHaveAttribute(
            "href",
            dailyDigestNotificationHref,
          );
          await expect(noticeLink).toContainText(
            copy.Notifications.dailyDigestReady,
          );
          await noticeLink.focus();
          await page.keyboard.press("Enter");
          await expect(tray).toBeHidden();
          await expect(page).toHaveURL(
            new URL(dailyDigestNotificationHref, fixtureOrigin).href,
          );
          await expect(toggle).toHaveAttribute("aria-expanded", "true");
          await expect(toggle).toBeFocused();
          await expect(pendingLink).toBeVisible();
          await expect(acceptedLink).toBeVisible();
        }

        await followDigestNotice();
        if (locale === "en") await followDigestNotice();
        await expect
          .poll(async () => {
            const { readAt } = await database.notification.findUniqueOrThrow({
              where: { id: notice.id },
              select: { readAt: true },
            });
            return readAt !== null;
          })
          .toBe(true);

        if (locale === "en") {
          await acceptedLink.click();
          await expect(page).toHaveURL(new URL(taskPath, fixtureOrigin).href, {
            timeout: 20_000,
          });
          await expect(
            page
              .locator("[data-task-detail]")
              .getByRole("heading", { name: accepted.title, exact: true }),
          ).toBeVisible();
        } else {
          await pendingLink.click();
          await expect(page).toHaveURL(new URL(inboxPath, fixtureOrigin).href, {
            timeout: 20_000,
          });
          const card = page.getByRole("article", {
            name: pending.title,
            exact: true,
          });
          await expect(
            card.getByRole("heading", { name: pending.title }),
          ).toBeFocused();
        }
      } finally {
        await database.$transaction([
          database.notification.deleteMany({ where: { id: notice.id } }),
          database.task.deleteMany({
            where: {
              id: {
                in: [
                  pending.id,
                  waitingRequest.id,
                  waitingReview.id,
                  accepted.id,
                  personal.id,
                  changingVisibility.id,
                ],
              },
            },
          }),
          database.user.update({
            where: { id: recipientId },
            data: originalProfile,
          }),
        ]);
      }
    });
  }
});
