import { expect, test } from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS } from "../../prisma/seed-data";
import { mailSignInPath, mailWelcomePath } from "../../src/lib/mail-links";
import {
  browserTaskDatabase,
  fixtureOrigin,
} from "../helpers/task-detail-browser";

const database = browserTaskDatabase("P1-11 mail links");
const navigationTimeout = { timeout: 20_000 };

test.beforeAll(async () => {
  await seedDatabase(database);
});

test.afterAll(async () => {
  await database.$disconnect();
});

test("an English desktop task link opens the requested task after sign-in", async ({
  page,
}) => {
  const destination = `/tasks/${SEED_IDS.tasks.blocked}`;
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(mailSignInPath(destination));
  const signIn = page.locator("#test-sign-in");
  await expect(signIn).toBeEnabled(navigationTimeout);
  await signIn.press("Enter");

  await expect(page).toHaveURL(fixtureOrigin + destination, navigationTimeout);
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Build gala registration page",
    }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  await page.goto(
    `${mailSignInPath(destination)}&returnTo=${encodeURIComponent("//outside.example.invalid")}`,
  );
  await expect(page).toHaveURL(fixtureOrigin + "/");
});

test("an Arabic mobile request link resumes after sign-in and Welcome", async ({
  page,
  context,
}) => {
  const destination = `/inbox?tab=received&task=${SEED_IDS.tasks.executiveRequest}`;
  const where = { id: SEED_IDS.users.sara };
  const original = await database.user.findUniqueOrThrow({
    where,
    select: { onboardedAt: true, updatedAt: true },
  });
  try {
    await database.user.update({ where, data: { onboardedAt: null } });
    await context.addCookies([
      { name: "NEXT_LOCALE", value: "ar", url: fixtureOrigin },
    ]);
    await page.setViewportSize({ width: 375, height: 844 });
    await page.goto(mailSignInPath(destination));
    await page.locator("#test-persona").selectOption("sara");
    const signIn = page.locator("#test-sign-in");
    await expect(signIn).toBeEnabled(navigationTimeout);
    await signIn.press("Enter");

    await expect(page).toHaveURL(
      fixtureOrigin + mailWelcomePath(destination),
      navigationTimeout,
    );
    const skip = page.locator("#welcome-skip");
    await expect(skip).toBeEnabled(navigationTimeout);
    await skip.press("Enter");

    await expect(page).toHaveURL(
      fixtureOrigin + destination,
      navigationTimeout,
    );
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(
      page.getByRole("tab", { name: ar.Inbox.forMe }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(
      page.getByRole("heading", {
        level: 2,
        name: "Chairman sponsor briefing",
      }),
    ).toBeFocused(navigationTimeout);
  } finally {
    await database.user.update({ where, data: original });
  }
});
