import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS, SEED_REFERENCE_ISO } from "../../prisma/seed-data";
import { searchActorHeader, searchResultSchema } from "../../src/lib/search";
import {
  browserTaskDatabase,
  fixtureOrigin,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

const database = browserTaskDatabase("P1-13 search and keyboard shortcuts");
const actorId = SEED_IDS.users.ali;
const searchPath = "/api/search";
const sharedTaskId = SEED_IDS.tasks.review;
const doneEligibleId = SEED_IDS.tasks.privateAli;
const fixedTime = new Date(SEED_REFERENCE_ISO);

async function expectAppPath(page: Page, path: string) {
  await expect(page).toHaveURL(new URL(path, fixtureOrigin).href, {
    timeout: 20_000,
  });
}

function searchResponse(
  page: Page,
  match: (query: URLSearchParams) => boolean,
) {
  return page.waitForResponse(
    (response) => {
      const url = new URL(response.url());
      return (
        url.pathname === searchPath &&
        response.request().method() === "GET" &&
        match(url.searchParams)
      );
    },
    { timeout: 20_000 },
  );
}

async function typeQuery(page: Page, input: Locator, query: string) {
  const [response] = await Promise.all([
    searchResponse(page, (params) => params.get("q") === query),
    input.fill(query),
  ]);
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect(response.request().headers()[searchActorHeader]).toBe(actorId);
  return searchResultSchema.parse(await response.json());
}

async function key(
  target: Locator,
  code: string,
  keyValue: string,
  modifiers: KeyboardEventInit = {},
) {
  await target.dispatchEvent("keydown", {
    code,
    key: keyValue,
    bubbles: true,
    cancelable: true,
    ...modifiers,
  });
}

test.describe("P1-13 search and keyboard shortcuts", () => {
  test.beforeAll(async () => {
    await seedDatabase(database);
  });

  test.afterAll(async () => {
    await database.$disconnect();
  });

  test("search binds queries and recents to the current account", async ({
    request,
  }) => {
    const query = `${searchPath}?q=${encodeURIComponent("ساره")}`;
    const signedOut = await request.get(query, {
      headers: { [searchActorHeader]: actorId },
    });
    expect(signedOut.status()).toBe(401);
    expect(signedOut.headers()["cache-control"]).toContain("no-store");

    await signInTaskPersona(request, "ali");
    const staleActor = await request.get(query, {
      headers: { [searchActorHeader]: SEED_IDS.users.sara },
    });
    expect(staleActor.status()).toBe(403);
    expect(staleActor.headers()["cache-control"]).toContain("no-store");

    const markers = new URLSearchParams();
    markers.append("recent", `task:${sharedTaskId}`);
    markers.append("recent", `task:${SEED_IDS.tasks.privateSara}`);
    const recents = await request.get(`${searchPath}?${markers}`, {
      headers: { [searchActorHeader]: actorId },
    });
    expect(recents.status()).toBe(200);
    expect(recents.headers()["cache-control"]).toContain("no-store");
    const { tasks } = searchResultSchema.parse(await recents.json());
    expect(tasks.map(({ id }) => id)).toEqual([sharedTaskId]);
  });

  for (const variant of [
    { locale: "en", theme: "LIGHT", width: 1440, height: 1000, copy: en },
    { locale: "ar", theme: "DARK", width: 375, height: 844, copy: ar },
  ] as const) {
    const { locale, theme, width, height, copy } = variant;

    test(`${locale}/${width}: keeps the first query while the search options load`, async ({
      page,
    }) => {
      const where = { id: actorId };
      const original = await database.user.findUniqueOrThrow({
        where,
        select: { locale: true, theme: true, updatedAt: true },
      });
      let release!: () => void;
      let scriptRequested!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const firstScript = new Promise<void>((resolve) => {
        scriptRequested = resolve;
      });
      const isAppScript = (url: URL) =>
        url.origin === fixtureOrigin &&
        url.pathname.startsWith("/_next/static/") &&
        url.pathname.endsWith(".js");

      try {
        await database.user.update({ where, data: { locale, theme } });
        await signInTaskPersona(page.request, "ali");
        await page.setViewportSize({ width, height });
        const hydrated = page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname === "/api/notifications/unread" &&
            response.ok(),
        );
        await page.goto("/", { waitUntil: "load" });
        await hydrated;
        await page.route(isAppScript, async (route) => {
          scriptRequested();
          await held;
          await route.continue();
        });

        await page
          .getByRole("button", { name: copy.Shell.search })
          .press("Enter");
        await firstScript;
        const palette = page.getByRole("dialog", { name: copy.Search.title });
        const loadingInput = palette.getByRole("searchbox", {
          name: copy.Search.input,
        });
        await expect(loadingInput).toBeFocused();
        await expect(palette.locator("[cmdk-input]")).toHaveCount(0);
        const query = locale === "ar" ? "ساره" : "Sara";
        await page.keyboard.insertText(query);
        await expect(loadingInput).toHaveValue(query);

        const search = searchResponse(
          page,
          (params) => params.get("q") === query,
        );
        release();
        const response = await search;
        expect(response.status()).toBe(200);
        expect(response.request().headers()[searchActorHeader]).toBe(actorId);
        await expect(palette.locator("[cmdk-input]")).toHaveValue(query);
        await expect(
          palette.getByRole("combobox", { name: copy.Search.input }),
        ).toBeFocused();
        await expect(
          palette
            .getByRole("option")
            .filter({ hasText: query === "Sara" ? "Sara" : "سارة" })
            .first(),
        ).toBeVisible();
      } finally {
        release();
        await page.unroute(isAppScript);
        await database.user.update({ where, data: original });
      }
    });

    test(`${locale}/${width}: search matches owner aliases, protects privacy and opens recent work`, async ({
      page,
    }) => {
      const where = { id: actorId };
      const original = await database.user.findUniqueOrThrow({
        where,
        select: { locale: true, theme: true, updatedAt: true },
      });
      const shared = await database.task.findUniqueOrThrow({
        where: { id: sharedTaskId },
        select: { title: true, ownerId: true },
      });
      const foreignPrivate = await database.task.findUniqueOrThrow({
        where: { id: SEED_IDS.tasks.privateSara },
        select: { title: true },
      });
      expect(shared.ownerId).toBe(SEED_IDS.users.sara);
      expect(
        shared.title.includes("Sara") || shared.title.includes("سارة"),
      ).toBe(false);

      try {
        await database.user.update({ where, data: { locale, theme } });
        await signInTaskPersona(page.request, "ali");
        await page.setViewportSize({ width, height });
        await page.setExtraHTTPHeaders({
          "x-mahamm-test-now": SEED_REFERENCE_ISO,
        });
        await page.clock.setFixedTime(fixedTime);
        const navigationResponse = await page.goto("/", { waitUntil: "load" });
        expect(navigationResponse?.status()).toBe(200);
        const html = page.locator("html");
        const main = page.locator("#main-content");
        await expect(html).toHaveAttribute("lang", locale);
        await expect(html).toHaveAttribute(
          "dir",
          locale === "ar" ? "rtl" : "ltr",
        );
        await expect(html).toHaveAttribute("data-theme", theme.toLowerCase());

        const trigger = page.getByRole("button", {
          name: copy.Shell.search,
          exact: true,
        });
        const palette = page.getByRole("dialog", {
          name: copy.Search.title,
          exact: true,
        });
        const input = palette.getByRole("combobox", {
          name: copy.Search.input,
          exact: true,
        });
        const sharedResult = palette
          .getByRole("option")
          .filter({ hasText: shared.title });
        await expect(trigger).toBeEnabled();
        if (width === 375) await trigger.click();
        else await trigger.press("Enter");
        await expect(input).toBeFocused();
        await expect(
          palette.getByRole("option", {
            name: copy.Projects.newProject,
            exact: true,
          }),
        ).toBeVisible();
        await expect(
          palette.getByRole("option", {
            name: copy.Search.goToReview,
            exact: true,
          }),
        ).toBeVisible();

        for (const alias of ["سارة", "ساره"]) {
          const { tasks, people } = await typeQuery(page, input, alias);
          await expect(sharedResult).toBeVisible();
          const taskIds = tasks.map(({ id }) => id);
          expect(taskIds).toContain(sharedTaskId);
          expect(taskIds).not.toContain(SEED_IDS.tasks.privateSara);
          expect(taskIds).not.toContain(SEED_IDS.tasks.executiveRequest);
          expect(people.map(({ id }) => id)).toContain(SEED_IDS.users.sara);
          expect(
            await palette
              .getByRole("option")
              .evaluateAll(
                (options, title) =>
                  options.some((option) => option.textContent?.includes(title)),
                foreignPrivate.title,
              ),
          ).toBe(false);
        }
        const { violations } = await new AxeBuilder({ page })
          .include('[role="dialog"]')
          .analyze();
        expect(
          violations.filter(
            ({ impact }) => impact === "serious" || impact === "critical",
          ),
        ).toEqual([]);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        await typeQuery(page, input, shared.title);
        await expect(sharedResult).toHaveAttribute("aria-selected", "true");
        await input.press("Enter");
        await expectAppPath(page, `/tasks/${sharedTaskId}`);
        await expect(
          page
            .locator("[data-task-detail]")
            .getByRole("heading", { name: shared.title, exact: true }),
        ).toBeVisible();
        await expect(palette).toBeHidden();

        await page.goBack();
        await expectAppPath(page, "/");
        const [recents] = await Promise.all([
          searchResponse(
            page,
            (params) =>
              !params.has("q") &&
              params.getAll("recent").includes(`task:${sharedTaskId}`),
          ),
          trigger.press("Enter"),
        ]);
        expect(recents.status()).toBe(200);
        await expect(input).toHaveValue("");
        await expect(sharedResult).toBeVisible();
        await input.press("Escape");
        await expect(palette).toBeHidden();
        await expect(trigger).toBeFocused();

        await page.setViewportSize({ width: 1440, height: 1000 });
        const help = page.getByRole("dialog", {
          name: copy.Search.shortcuts,
          exact: true,
        });
        const shiftSlash = { shiftKey: true };
        const slash = locale === "ar" ? "ظ" : "/";
        const capture = page.locator("#capture-input-desktop");
        await capture.focus();
        await key(capture, "KeyK", locale === "ar" ? "ن" : "k", {
          ctrlKey: true,
        });
        await key(capture, "Slash", slash, shiftSlash);
        await expect(palette).toBeHidden();
        await expect(help).toBeHidden();
        await expect(capture).toBeFocused();

        await main.focus();
        await key(main, "KeyK", locale === "ar" ? "ن" : "k", {
          ctrlKey: true,
          isComposing: true,
        });
        await expect(palette).toBeHidden();
        await key(main, "Slash", slash);
        await expect(capture).toBeFocused();
        await main.focus();
        await key(main, "Slash", slash, shiftSlash);
        await expect(
          help.getByRole("heading", {
            name: copy.Search.shortcuts,
            exact: true,
          }),
        ).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(help).toBeHidden();

        const row = page.locator(
          `[data-my-day-list] [data-task-id="${doneEligibleId}"]`,
        );
        const taskLink = row.locator("[data-task-open]");
        await expect(
          row.getByRole("button", {
            name: copy.MyDay.action.COMPLETE,
            exact: true,
          }),
        ).toBeEnabled();
        let statusWrites = 0;
        await page.route(`**/api/tasks/${doneEligibleId}/status`, (route) => {
          statusWrites++;
          return route.abort();
        });
        const g = locale === "ar" ? "ل" : "g";
        const d = locale === "ar" ? "ي" : "d";
        await taskLink.focus();
        await key(taskLink, "KeyG", g);
        await key(taskLink, "KeyD", d);
        await expectAppPath(page, "/");
        expect(statusWrites).toBe(0);
        await main.focus();
        await key(main, "KeyG", g);
        await key(main, "KeyI", locale === "ar" ? "ه" : "i");
        await expectAppPath(page, "/inbox");
        await main.focus();
        await key(main, "KeyG", g);
        await key(main, "KeyD", d);
        await expectAppPath(page, "/");
        expect(statusWrites).toBe(0);
        expect(
          (
            await database.task.findUniqueOrThrow({
              where: { id: doneEligibleId },
              select: { status: true },
            })
          ).status,
        ).toBe("IN_PROGRESS");

        await main.focus();
        await key(main, "Slash", slash, shiftSlash);
        const characterShortcuts = help.getByRole("switch", {
          name: copy.Search.characterShortcuts,
          exact: true,
        });
        await expect(characterShortcuts).toBeChecked();
        await characterShortcuts.press("Space");
        await expect(characterShortcuts).not.toBeChecked();
        await page.keyboard.press("Escape");
        await expect(help).toBeHidden();

        await main.focus();
        await key(main, "Slash", slash, shiftSlash);
        await expect(help).toBeHidden();
        await expect(main).toBeFocused();
        await key(main, "KeyK", locale === "ar" ? "ن" : "k", {
          ctrlKey: locale === "en",
          metaKey: locale === "ar",
        });
        await expect(input).toBeFocused();
        await palette
          .getByRole("button", {
            name: copy.Search.shortcuts,
            exact: true,
          })
          .press("Enter");
        await expect(characterShortcuts).not.toBeChecked();
        await page.keyboard.press("Escape");
        await expect(help).toBeHidden();

        await trigger.press("Enter");
        const projectQuery = copy.Projects.newProject;
        const projectAction = palette.getByRole("option", {
          name: projectQuery,
          exact: true,
        });
        if (locale === "en") {
          const matchesProjectQuery = (params: URLSearchParams) =>
            params.get("q") === projectQuery;
          await page.route(
            (url) =>
              url.pathname === searchPath &&
              matchesProjectQuery(url.searchParams),
            (route) =>
              route.fulfill({
                status: 500,
                json: { error: { code: "UNAVAILABLE" } },
              }),
            { times: 1 },
          );
          const [failed] = await Promise.all([
            searchResponse(page, matchesProjectQuery),
            input.fill(projectQuery),
          ]);
          expect(failed.status()).toBe(500);
          await expect(projectAction).toHaveAttribute("aria-selected", "true");
          const [retried] = await Promise.all([
            searchResponse(page, matchesProjectQuery),
            palette
              .getByRole("button", { name: copy.Search.retry, exact: true })
              .press("Enter"),
          ]);
          expect(retried.status()).toBe(200);
          await expectAppPath(page, "/");
          await expect(palette).toBeVisible();
        } else {
          await typeQuery(page, input, projectQuery);
        }
        await expect(projectAction).toHaveAttribute("aria-selected", "true");
        await input.press("Enter");
        await expectAppPath(page, "/projects?new=1");
        const createProject = page.getByRole("dialog", {
          name: copy.Projects.createTitle,
          exact: true,
        });
        await expect(createProject.locator("#project-name")).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(createProject).toBeHidden();
        await expectAppPath(page, "/projects");
        await expect(page.locator("#project-new")).toBeFocused();
      } finally {
        await database.user.update({ where, data: original });
      }
    });
  }
});
