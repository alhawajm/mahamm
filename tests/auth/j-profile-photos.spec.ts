import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator } from "@playwright/test";
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS, SEED_REFERENCE_ISO } from "../../prisma/seed-data";
import {
  browserTaskDatabase,
  fixtureOrigin,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

const database = browserTaskDatabase("P3-07 profile photos");
const { hassan, omar, sara } = SEED_IDS.users;
const avatarPath = (userId: string) => `/api/team/${userId}/avatar`;
const checkedAt = new Date(SEED_REFERENCE_ISO);
// Synthetic 64 × 32 two-color JPEG, so the browser checks a decoded image and square crop.
const photo = Buffer.from(
  "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAgAEADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDiqKKK/pMgKKKKAP0Sooor+bCwooooA/O2iiiv6TICiiigD9EqKKK/mwsKKKKAP//Z",
  "base64",
);
const photoUsers = [hassan, sara, omar];
const layouts = [
  { locale: "en", width: 375, theme: "LIGHT" },
  { locale: "ar", width: 375, theme: "DARK" },
  { locale: "en", width: 1440, theme: "DARK" },
  { locale: "ar", width: 1440, theme: "LIGHT" },
] as const;

let restoreFixtures: (() => Promise<void>) | undefined;

test.beforeAll(async () => {
  await seedDatabase(database);
  const previousPhotos = await database.userProfilePhoto.findMany({
    where: { userId: { in: photoUsers } },
  });
  const previousOmar = await database.user.findUniqueOrThrow({
    where: { id: omar },
    select: { active: true, updatedAt: true },
  });
  restoreFixtures = async () => {
    await database.$transaction([
      database.userProfilePhoto.deleteMany({
        where: { userId: { in: photoUsers } },
      }),
      database.userProfilePhoto.createMany({ data: previousPhotos }),
      database.user.update({ where: { id: omar }, data: previousOmar }),
    ]);
  };

  await database.$transaction([
    database.userProfilePhoto.deleteMany({
      where: { userId: { in: photoUsers } },
    }),
    database.userProfilePhoto.createMany({
      data: [
        { userId: hassan, photo, checkedAt },
        { userId: sara, photo: null, checkedAt },
        { userId: omar, photo, checkedAt },
      ],
    }),
    database.user.update({ where: { id: omar }, data: { active: false } }),
  ]);
});

test.afterAll(async () => {
  try {
    await restoreFixtures?.();
  } finally {
    await database.$disconnect();
  }
});

async function expectPhoto(container: Locator) {
  const image = container.locator(`img[src="${avatarPath(hassan)}"]`);
  await expect(image).toBeVisible({ timeout: 45_000 });
  await expect
    .poll(() =>
      image.evaluate((element: HTMLImageElement) => element.naturalWidth),
    )
    .toBe(64);
  await expect(image).toHaveAttribute("alt", "");
  await expect(image).toHaveCSS("object-fit", "cover");
}

for (const { locale, width, theme } of layouts) {
  test(`${locale}: photos and initials at ${width} px in ${theme.toLowerCase()}`, async ({
    browser,
  }, testInfo) => {
    test.setTimeout(180_000);
    const phone = width === 375;
    const previous = await database.user.findUniqueOrThrow({
      where: { id: hassan },
      select: { locale: true, theme: true, updatedAt: true },
    });
    const context = await browser.newContext({
      baseURL: fixtureOrigin,
      viewport: { width, height: phone ? 844 : 960 },
      hasTouch: phone,
      isMobile: phone,
      reducedMotion: "reduce",
    });
    try {
      await database.user.update({
        where: { id: hassan },
        data: { locale, theme },
      });
      await signInTaskPersona(context.request, "hassan");
      const page = await context.newPage();
      const name = locale === "ar" ? "حسن" : "Hassan";
      expect(
        (await page.goto("/team", { waitUntil: "domcontentloaded" }))?.status(),
      ).toBe(200);
      const html = page.locator("html");
      await expect(html).toHaveAttribute("lang", locale);
      await expect(html).toHaveAttribute(
        "dir",
        locale === "ar" ? "rtl" : "ltr",
      );
      await expect(html).toHaveAttribute("data-theme", theme.toLowerCase());

      const account = page.locator(
        phone ? "#phone-account-menu-trigger" : "#account-menu-trigger",
      );
      await expect(account).toHaveAccessibleName(name);
      await expectPhoto(account);

      const card = page.locator(`[data-team-card][data-person-id="${hassan}"]`);
      await expectPhoto(card);
      const noPhoto = page.locator(
        `[data-team-card][data-person-id="${sara}"]`,
      );
      await expect(
        noPhoto.getByText(locale === "ar" ? "س" : "S", { exact: true }),
      ).toBeVisible();
      await expect(noPhoto.locator("img")).toHaveCount(0);
      await expect(
        page.locator(`[data-team-card][data-person-id="${omar}"]`),
      ).toHaveCount(0);
      if ((locale === "en" && !phone) || (locale === "ar" && phone)) {
        const path = testInfo.outputPath("team-with-profile-photos.png");
        await page.screenshot({ animations: "disabled", path });
        await testInfo.attach("Team photos and initials", { path });
      }

      const openPerson = card.getByRole("link", { name, exact: true });
      if (phone) await openPerson.tap();
      else {
        await openPerson.focus();
        await expect(openPerson).toBeFocused();
        await openPerson.press("Enter");
      }
      await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible({
        timeout: 45_000,
      });
      await expectPhoto(page.locator("[data-team-person]"));
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width);

      expect(
        (
          await page.goto("/settings", { waitUntil: "domcontentloaded" })
        )?.status(),
      ).toBe(200);
      await expectPhoto(
        page.locator('section[aria-labelledby="settings-profile"]'),
      );
      const { violations } = await new AxeBuilder({ page })
        .include("main")
        .analyze();
      expect(
        violations.filter(
          ({ impact }) => impact === "serious" || impact === "critical",
        ),
      ).toEqual([]);
    } finally {
      await context.close();
      await database.user.update({ where: { id: hassan }, data: previous });
    }
  });
}

test("avatar responses require a signed-in colleague and an active profile with a cached photo", async ({
  browser,
  request,
}) => {
  expect((await request.get(avatarPath(hassan))).status()).toBe(401);
  const colleague = await browser.newContext({ baseURL: fixtureOrigin });
  try {
    await signInTaskPersona(colleague.request, "ali");
    const image = await colleague.request.get(avatarPath(hassan));
    expect(image.status()).toBe(200);
    expect(image.headers()).toMatchObject({
      "content-type": "image/jpeg",
      "cross-origin-resource-policy": "same-origin",
    });
    expect(image.headers()["cache-control"]).toContain("private");
    expect(image.headers()["cache-control"]).toContain("no-store");
    expect(await image.body()).toEqual(photo);
    expect((await colleague.request.get(avatarPath(sara))).status()).toBe(404);
    expect((await colleague.request.get(avatarPath(omar))).status()).toBe(404);
  } finally {
    await colleague.close();
  }
});
