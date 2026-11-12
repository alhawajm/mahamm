import {
  expect,
  test,
  type CDPSession,
  type Locator,
  type Page,
} from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };

type Locale = "en" | "ar";
const messages = { en, ar };

function firstTask(page: Page, locale: Locale) {
  return page.locator("#content [data-status]").filter({
    hasText: messages[locale].Ui.content.sampleTitle,
  });
}

function toast(page: Page, message: string) {
  return page.locator('li[data-state="open"]').filter({ hasText: message });
}

async function touch(
  client: CDPSession,
  type: "touchStart" | "touchMove" | "touchEnd",
  x: number,
  y: number,
) {
  await client.send("Input.dispatchTouchEvent", {
    type,
    touchPoints:
      type === "touchEnd"
        ? []
        : [{ x, y, id: 1, radiusX: 1, radiusY: 1, force: 1 }],
  });
}

async function longPress(page: Page, trigger: Locator, menu: Locator) {
  await trigger.scrollIntoViewIfNeeded();
  const box = await trigger.boundingBox();
  if (!box) throw new Error("Status trigger must have a touch target.");
  const client = await page.context().newCDPSession(page);
  try {
    await client.send("Emulation.setTouchEmulationEnabled", {
      enabled: true,
      maxTouchPoints: 1,
    });
    await touch(
      client,
      "touchStart",
      box.x + box.width / 2,
      box.y + box.height / 2,
    );
    await expect(menu).toBeVisible({ timeout: 3000 });
    await touch(client, "touchEnd", 0, 0);
  } finally {
    await client.detach();
  }
}

async function swipe(page: Page, row: Locator, delta: number) {
  const title = row.locator('bdi[dir="auto"]').first();
  await title.scrollIntoViewIfNeeded();
  const box = await title.boundingBox();
  if (!box) throw new Error("Task title must have a swipe surface.");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const client = await page.context().newCDPSession(page);
  try {
    await client.send("Emulation.setTouchEmulationEnabled", {
      enabled: true,
      maxTouchPoints: 1,
    });
    await touch(client, "touchStart", x, y);
    await touch(client, "touchMove", x + delta * 0.6, y);
    await expect(row).toHaveAttribute("data-dragging", "true");
    const displacement = await row.evaluate(
      (node) => new DOMMatrix(getComputedStyle(node).transform).m41,
    );
    expect(displacement).toBeCloseTo(delta * 0.6, 0);
    await touch(client, "touchMove", x + delta, y);
    await touch(client, "touchEnd", 0, 0);
    await expect(row).not.toHaveAttribute("data-dragging");
  } finally {
    await client.detach();
  }
}

for (const locale of ["en", "ar"] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`${locale}/${theme}: status menus, task actions and content semantics`, async ({
      page,
      context,
      baseURL,
    }, testInfo) => {
      if (!baseURL)
        throw new Error("Content tests require an explicit origin.");
      const t = messages[locale].Ui;
      const errors: string[] = [];
      const writes: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("request", (request) => {
        if (
          request.method() !== "GET" &&
          new URL(request.url()).pathname.startsWith("/api/")
        )
          writes.push(request.method());
      });
      await context.addCookies([
        { name: "NEXT_LOCALE", value: locale, url: baseURL },
        { name: "MAHAMM_THEME", value: theme, url: baseURL },
      ]);
      await page.goto("/dev/components?allStates=1");
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await page.evaluate(async () => document.fonts.ready);
      const selection = page.locator("#selection");
      const status = selection.locator('button[aria-haspopup="menu"]');
      const row = firstTask(page, locale);
      const menu = page.getByRole("menu", { name: t.status.menu, exact: true });
      await expect(status).toHaveCount(1);
      await expect(status).toHaveAccessibleName(t.status.IN_PROGRESS);
      await expect(row).toHaveAttribute("data-status", "IN_PROGRESS");
      await expect(
        selection.getByRole("button", { name: t.status.TODO, exact: true }),
      ).toBeDisabled();
      await status.click();
      await expect(status).toHaveAccessibleName(t.status.IN_REVIEW);
      await expect(row).toHaveAttribute("data-status", "IN_REVIEW");

      await status.focus();
      await status.press("Shift+F10");
      await expect(menu).toBeVisible();
      await expect(menu.getByRole("menuitem")).toHaveCount(5);
      await menu
        .getByRole("menuitem", { name: t.status.DROPPED, exact: true })
        .focus();
      await page.keyboard.press("Enter");
      await expect(menu).toBeHidden();
      await expect(status).toHaveAccessibleName(t.status.DROPPED);
      await expect(row).toHaveAttribute("data-status", "DROPPED");
      await expect(status).toBeFocused();
      const title = row.locator('bdi[dir="auto"]').first();
      await expect(title).toHaveText(t.content.sampleTitle);
      await expect(title).toHaveCSS(
        "text-decoration-line",
        locale === "ar" ? "none" : "line-through",
      );
      await status.click({ button: "right" });
      await expect(menu).toBeVisible();
      // Modal menu content hides its background from the accessibility tree.
      await expect(status).toHaveAttribute("aria-label", t.status.DROPPED);
      await menu
        .getByRole("menuitem", { name: t.status.DONE, exact: true })
        .click();
      await expect(menu).toBeHidden();
      await expect(row).toHaveAttribute("data-status", "DONE");
      if (testInfo.project.name === "phone") {
        await longPress(page, status, menu);
        await expect(status).toHaveAttribute("aria-label", t.status.DONE);
        await page.keyboard.press("Escape");
        await expect(menu).toBeHidden();
        await expect(status).toHaveAccessibleName(t.status.DONE);
      }

      const avatar = selection
        .getByRole("img", { name: t.content.owner, exact: true })
        .first();
      await expect(avatar.locator("bdi")).toHaveText(
        locale === "ar" ? "سأ" : "SA",
      );
      const overflow = selection.getByRole("img", {
        name: t.content.more.replace("{count}", "2"),
        exact: true,
      });
      await expect(overflow).toBeVisible();
      await expect(overflow.locator("bdi")).toHaveText("+2");
      await expect(selection.getByRole("img")).toHaveCount(5);
      const neutrals = await selection
        .getByRole("img")
        .evaluateAll((nodes) =>
          nodes.map((node) => getComputedStyle(node).backgroundColor),
        );
      expect(new Set(neutrals).size).toBe(1);

      const content = page.locator("#content");
      const collapse = content.locator("button[aria-expanded]");
      await expect(collapse).toHaveAttribute("aria-expanded", "true");
      await collapse.click();
      await expect(collapse).toHaveAttribute("aria-expanded", "false");
      await expect(row).toHaveCount(0);
      await collapse.click();
      await expect(row).toBeVisible();
      await expect(collapse).toHaveAttribute("aria-expanded", "true");
      await expect(
        content.getByRole("status", { name: t.content.skeleton }),
      ).toHaveCount(3);
      await expect(
        content.getByText(t.content.blocked, { exact: true }),
      ).toBeVisible();
      await expect(
        content.getByText(t.content.priority, { exact: true }),
      ).toBeVisible();
      await row
        .getByRole("button", { name: t.overlays.showToast, exact: true })
        .click();
      await expect(toast(page, t.saved)).toBeVisible();
      await toast(page, t.saved)
        .getByRole("button", { name: t.undo, exact: true })
        .click();
      await expect(toast(page, t.restored)).toBeVisible();
      await toast(page, t.restored)
        .getByRole("button", { name: t.close, exact: true })
        .click();
      await expect(toast(page, t.restored)).toBeHidden();
      await row
        .getByRole("button", { name: t.button.secondary, exact: true })
        .click();
      await expect(page.locator("#dates-heading")).toBeInViewport();

      const progress = page.getByRole("progressbar", {
        name: t.content.progress,
        exact: true,
      });
      await expect(progress).toHaveAttribute("aria-valuemin", "0");
      await expect(progress).toHaveAttribute("aria-valuemax", "100");
      await expect(progress).toHaveAttribute("aria-valuenow", "60");
      await expect(progress).toHaveAttribute(
        "aria-valuetext",
        t.content.progress,
      );
      const geometry = await progress.evaluate((node) => {
        const track = node.getBoundingClientRect();
        return {
          x: track.x,
          width: track.width,
          segments: Array.from(node.children).map((child) => {
            const box = child.getBoundingClientRect();
            return { x: box.x, width: box.width };
          }),
        };
      });
      expect(geometry.segments).toHaveLength(4);
      const expected = [0.6, 0.2, 0.1, 0.1];
      for (const [index, segment] of geometry.segments.entries()) {
        expect(segment.width).toBeCloseTo(geometry.width * expected[index], 0);
        expect(segment.x).toBeGreaterThanOrEqual(geometry.x - 1);
        expect(segment.x + segment.width).toBeLessThanOrEqual(
          geometry.x + geometry.width + 1,
        );
        if (index > 0) {
          const previous = geometry.segments[index - 1];
          if (locale === "ar") expect(segment.x).toBeLessThan(previous.x);
          else expect(segment.x).toBeGreaterThan(previous.x);
        }
      }
      expect(geometry.segments[0].x < geometry.segments[1].x).toBe(
        locale === "en",
      );
      const legend = progress.locator("..").getByRole("listitem");
      const legendLabels = [
        t.status.DONE,
        t.status.IN_PROGRESS,
        t.status.IN_REVIEW,
        t.status.TODO,
      ];
      for (const [index, label] of legendLabels.entries()) {
        await expect(legend.nth(index)).toContainText(label);
        await expect(legend.nth(index).locator("bdi")).toHaveText(
          ["12", "4", "2", "2"][index],
        );
      }
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      expect(errors).toEqual([]);
      expect(writes).toEqual([]);
      await content.screenshot({ path: testInfo.outputPath("content.png") });
    });

    test(`${locale}/${theme}: task swipes follow the finger and mirror reading direction`, async ({
      page,
      context,
      baseURL,
    }) => {
      if (!baseURL)
        throw new Error("Content tests require an explicit origin.");
      const t = messages[locale].Ui;
      await context.addCookies([
        { name: "NEXT_LOCALE", value: locale, url: baseURL },
        { name: "MAHAMM_THEME", value: theme, url: baseURL },
      ]);
      await page.goto("/dev/components?allStates=1");
      await expect(page.locator("html")).toHaveAttribute(
        "dir",
        locale === "ar" ? "rtl" : "ltr",
      );
      const row = firstTask(page, locale);
      const end = locale === "ar" ? -85 : 85;
      await swipe(page, row, end);
      await expect(toast(page, t.saved)).toBeVisible();
      await toast(page, t.saved)
        .getByRole("button", { name: t.close, exact: true })
        .click();
      await swipe(page, row, -end);
      await expect(page.locator("#dates-heading")).toBeInViewport();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    });
  }
}
