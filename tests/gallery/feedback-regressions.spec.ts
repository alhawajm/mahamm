import { expect, test, type Locator, type Page } from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };

type UiMessages = typeof en.Ui;

function toast(page: Page, message: string) {
  return page.locator('li[data-state="open"]').filter({ hasText: message });
}

async function closeToast(page: Page, current: Locator, labels: UiMessages) {
  const close = current.getByRole("button", {
    name: labels.close,
    exact: true,
  });
  await close.focus();
  await expect(close).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(current).toBeHidden();
}

async function expectFreshQueueExpires(page: Page, labels: UiMessages) {
  const queue = page.locator("#overlays").getByRole("button", {
    name: labels.overlays.queue,
    exact: true,
  });
  await queue.scrollIntoViewIfNeeded();
  await queue.focus();
  await page.keyboard.press("Enter");
  await page.mouse.move(0, 0);
  await expect(queue).toBeFocused();
  const first = toast(page, labels.saved);
  await expect(first).toBeVisible();
  await expect(first).toBeHidden({ timeout: 7000 });
  const second = toast(page, labels.overlays.queued);
  await expect(second).toBeVisible();
  await closeToast(page, second, labels);
}

async function touchCompleteFromBody(
  page: Page,
  labels: UiMessages,
  rtl: boolean,
) {
  const row = page.locator("#content [data-status]").filter({
    hasText: labels.content.sampleTitle,
  });
  const title = row.locator('bdi[dir="auto"]').first();
  await title.scrollIntoViewIfNeeded();
  expect(
    await page.evaluate(() => document.activeElement === document.body),
  ).toBe(true);
  const box = await title.boundingBox();
  if (!box) throw new Error("The task must expose a touch swipe surface.");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const delta = rtl ? -85 : 85;
  const client = await page.context().newCDPSession(page);
  try {
    await client.send("Emulation.setTouchEmulationEnabled", {
      enabled: true,
      maxTouchPoints: 1,
    });
    await client.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ id: 1, x, y }],
    });
    await client.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ id: 1, x: x + delta * 0.6, y }],
    });
    await expect(row).toHaveAttribute("data-dragging", "true");
    await client.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ id: 1, x: x + delta, y }],
    });
    await client.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  } finally {
    await client.detach();
  }
  await expect(toast(page, labels.saved)).toBeVisible();
  expect(
    await page.evaluate(() => document.activeElement === document.body),
  ).toBe(true);
}

for (const locale of ["en", "ar"] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`${locale}/${theme}: toast timers recover from removed and nonfocusable invokers`, async ({
      page,
      context,
      baseURL,
    }, testInfo) => {
      if (!baseURL)
        throw new Error("Feedback tests require an explicit origin.");
      const labels = (locale === "ar" ? ar : en).Ui;
      const writes: string[] = [];
      const errors: string[] = [];
      page.on("request", (request) => {
        if (
          request.method() !== "GET" &&
          new URL(request.url()).pathname.startsWith("/api/")
        )
          writes.push(request.method());
      });
      page.on("pageerror", (error) => errors.push(error.message));
      await context.addCookies([
        { name: "NEXT_LOCALE", value: locale, url: baseURL },
        { name: "MAHAMM_THEME", value: theme, url: baseURL },
      ]);
      await page.goto("/dev/components?allStates=1");
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      const trigger = page.locator("#overlays").getByRole("button", {
        name: labels.overlays.sheet,
        exact: true,
      });
      await trigger.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", {
        name: labels.overlays.captureTitle,
        exact: true,
      });
      await expect(dialog).toBeVisible();
      const submit = dialog.getByRole("button", {
        name: labels.overlays.captureAction,
        exact: true,
      });
      await submit.focus();
      await page.keyboard.press("Enter");
      await expect(dialog).toBeHidden();
      await expect(submit).toHaveCount(0);
      const captured = toast(page, labels.overlays.example);
      await expect(captured).toBeVisible();
      await closeToast(page, captured, labels);
      await expectFreshQueueExpires(page, labels);

      if (testInfo.project.name === "phone") {
        await page.reload();
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
        await touchCompleteFromBody(page, labels, locale === "ar");
        await closeToast(page, toast(page, labels.saved), labels);
        await expectFreshQueueExpires(page, labels);
      }
      expect(errors).toEqual([]);
      expect(writes).toEqual([]);
    });
  }
}
