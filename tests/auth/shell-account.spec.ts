import { PrismaPg } from "@prisma/adapter-pg";
import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS } from "../../prisma/seed-data";
import { PrismaClient } from "../../src/generated/prisma/client";

const origin = "http://localhost:3104";
const syntheticNames = {
  en: "Alexandria Elizabeth Montgomery Kensington Wellington Longname",
  ar: "اسم تجريبي طويل للغاية للتحقق من احتواء الاسم الكامل داخل الشريط الجانبي",
};

function requireTestDatabase() {
  const value = process.env.TEST_DATABASE_URL;
  if (value) {
    try {
      const url = new URL(value);
      if (
        ["postgres:", "postgresql:"].includes(url.protocol) &&
        decodeURIComponent(url.pathname.slice(1)).endsWith("_test")
      )
        return value;
    } catch {
      // Never expose a connection string in test errors.
    }
  }
  throw new Error(
    "Account layout tests require an isolated PostgreSQL _test URL.",
  );
}

const database = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: requireTestDatabase(),
    connectionTimeoutMillis: 5_000,
  }),
  log: [],
  errorFormat: "minimal",
});
function userStates() {
  return database.user.findMany({
    orderBy: { id: "asc" },
    select: {
      id: true,
      nameEn: true,
      nameAr: true,
      locale: true,
      theme: true,
      updatedAt: true,
    },
  });
}
type UserState = Awaited<ReturnType<typeof userStates>>[number];
let original: UserState[] = [];

async function signIn(request: APIRequestContext) {
  const csrf: unknown = await (await request.get("/api/auth/csrf")).json();
  if (
    !csrf ||
    typeof csrf !== "object" ||
    !("csrfToken" in csrf) ||
    typeof csrf.csrfToken !== "string" ||
    !csrf.csrfToken
  )
    throw new Error("The isolated sign-in endpoint returned no CSRF data.");
  const response = await request.post("/api/auth/callback/test-persona", {
    headers: { Origin: origin, "X-Auth-Return-Redirect": "1" },
    form: { persona: "ali", csrfToken: csrf.csrfToken, callbackUrl: origin },
    maxRedirects: 0,
  });
  expect(response.status()).toBeLessThan(500);
  const result: unknown = await response.json();
  if (
    !result ||
    typeof result !== "object" ||
    !("url" in result) ||
    typeof result.url !== "string"
  )
    throw new Error("The isolated sign-in endpoint returned no destination.");
  const destination = new URL(result.url, origin);
  expect(destination.origin).toBe(origin);
  expect(destination.searchParams.get("error")).toBeNull();
}

async function expectContainedAccount(
  page: Page,
  mode: "expanded" | "compact" | "phone",
  name: string,
  direction: "ltr" | "rtl",
) {
  const selector =
    mode === "phone" ? "#phone-account-menu-trigger" : "#account-menu-trigger";
  const account = page.locator(selector);
  await expect(account).toBeVisible();
  await expect(account).toHaveAccessibleName(name);
  await expect(account.locator("bdi[dir='auto']")).toHaveText(name);
  const metrics = await account.evaluate((button, expanded) => {
    const content = button.firstElementChild;
    const avatar = button.querySelector('[role="img"]');
    const text = button.querySelector("bdi[dir='auto']");
    const chevron = button.querySelector("svg");
    const container = button.closest("aside") ?? button.closest("header");
    if (
      !(content instanceof HTMLElement) ||
      !(avatar instanceof HTMLElement) ||
      !(text instanceof HTMLElement) ||
      !chevron ||
      !container ||
      !text.parentElement
    )
      throw new Error("The account control is missing its expected elements.");
    const box = button.getBoundingClientRect();
    const contentBox = content.getBoundingClientRect();
    const avatarBox = avatar.getBoundingClientRect();
    const textBox = text.getBoundingClientRect();
    const chevronBox = chevron.getBoundingClientRect();
    const contains = (outer: DOMRect, inner: DOMRect) =>
      inner.left >= outer.left - 1 &&
      inner.right <= outer.right + 1 &&
      inner.top >= outer.top - 1 &&
      inner.bottom <= outer.bottom + 1;
    return {
      accountWidth: box.width,
      accountHeight: box.height,
      containerWidth: container.getBoundingClientRect().width,
      accountContained: contains(container.getBoundingClientRect(), box),
      contentContained: contains(box, contentBox),
      avatarContained: contains(contentBox, avatarBox),
      avatarWidth: avatarBox.width,
      avatarHeight: avatarBox.height,
      chevronWidth: chevronBox.width,
      chevronContained: !expanded || contains(contentBox, chevronBox),
      textContained: !expanded || contains(contentBox, textBox),
      hasEllipsis:
        getComputedStyle(text).textOverflow === "ellipsis" &&
        text.scrollWidth > text.clientWidth,
      textPosition: getComputedStyle(text.parentElement).position,
      forwardOrder:
        avatarBox.right <= textBox.left + 1 &&
        textBox.right <= chevronBox.left + 1,
      reverseOrder:
        chevronBox.right <= textBox.left + 1 &&
        textBox.right <= avatarBox.left + 1,
    };
  }, mode === "expanded");
  expect(metrics.accountContained).toBe(true);
  expect(metrics.contentContained).toBe(true);
  expect(metrics.avatarContained).toBe(true);
  expect(metrics.avatarWidth).toBe(32);
  expect(metrics.avatarHeight).toBe(32);
  expect(metrics.accountHeight).toBeGreaterThanOrEqual(44);
  if (mode === "expanded") {
    expect(metrics.containerWidth).toBe(240);
    expect(metrics.chevronWidth).toBe(16);
    expect(metrics.chevronContained).toBe(true);
    expect(metrics.textContained).toBe(true);
    expect(metrics.hasEllipsis).toBe(true);
    expect(
      direction === "rtl" ? metrics.reverseOrder : metrics.forwardOrder,
    ).toBe(true);
  } else {
    expect(metrics.accountWidth).toBe(44);
    expect(metrics.chevronWidth).toBe(0);
    expect(metrics.textPosition).toBe("absolute");
    if (mode === "compact") expect(metrics.containerWidth).toBe(64);
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
}

test.describe("long account names remain inside the responsive shell", () => {
  test.describe.configure({ mode: "serial" });
  test.beforeAll(async () => {
    await seedDatabase(database);
  });
  test.beforeEach(async () => {
    original = await userStates();
  });
  test.afterEach(async () => {
    try {
      expect(
        (await userStates()).filter((user) => user.id !== SEED_IDS.users.ali),
      ).toEqual(original.filter((user) => user.id !== SEED_IDS.users.ali));
    } finally {
      const ali = original.find((user) => user.id === SEED_IDS.users.ali);
      if (ali) {
        const { id, ...state } = ali;
        await database.user.update({ where: { id }, data: state });
      }
    }
  });
  test.afterAll(async () => {
    await database.$disconnect();
  });

  for (const locale of ["en", "ar"] as const) {
    for (const theme of ["LIGHT", "DARK"] as const) {
      test(`${locale}/${theme}: full name stays accessible while layouts truncate safely`, async ({
        context,
        page,
      }) => {
        const messages = locale === "ar" ? ar : en;
        await database.user.update({
          where: { id: SEED_IDS.users.ali },
          data: {
            nameEn: syntheticNames.en,
            nameAr: syntheticNames.ar,
            locale,
            theme,
          },
        });
        await page.setViewportSize({ width: 1440, height: 1000 });
        await signIn(context.request);
        await page.goto("/");
        await page.evaluate(async () => {
          await document.fonts.ready;
        });
        await expect(page.locator("html")).toHaveAttribute(
          "dir",
          locale === "ar" ? "rtl" : "ltr",
        );
        await expectContainedAccount(
          page,
          "expanded",
          syntheticNames[locale],
          locale === "ar" ? "rtl" : "ltr",
        );
        await page
          .getByRole("button", {
            name: messages.Shell.collapseSidebar,
            exact: true,
          })
          .click();
        await expectContainedAccount(
          page,
          "compact",
          syntheticNames[locale],
          locale === "ar" ? "rtl" : "ltr",
        );
        await page
          .getByRole("button", {
            name: messages.Shell.expandSidebar,
            exact: true,
          })
          .click();
        await expectContainedAccount(
          page,
          "expanded",
          syntheticNames[locale],
          locale === "ar" ? "rtl" : "ltr",
        );
        await page.setViewportSize({ width: 768, height: 1000 });
        await expectContainedAccount(
          page,
          "compact",
          syntheticNames[locale],
          locale === "ar" ? "rtl" : "ltr",
        );
        await page.setViewportSize({ width: 375, height: 1000 });
        await expectContainedAccount(
          page,
          "phone",
          syntheticNames[locale],
          locale === "ar" ? "rtl" : "ltr",
        );
        await page.locator("#phone-account-menu-trigger").click();
        await expect(page.locator("#preference-language")).toBeEnabled();
        await page.keyboard.press("Escape");
        await expect(page.locator("#phone-account-menu-trigger")).toBeFocused();
      });
    }
  }
});
