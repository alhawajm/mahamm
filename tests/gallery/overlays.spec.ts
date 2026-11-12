import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import en from "../../messages/en.json" with { type: "json" };
import ar from "../../messages/ar.json" with { type: "json" };

for (const locale of ["en", "ar"] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`${locale}/${theme}: gallery, overlays, focus and feedback`, async ({
      page,
      context,
      baseURL,
    }, testInfo) => {
      if (!baseURL) throw new Error("An explicit base URL is required.");
      const t = (locale === "ar" ? ar : en).Ui;
      await context.addCookies([
        { name: "NEXT_LOCALE", value: locale, url: baseURL },
        { name: "MAHAMM_THEME", value: theme, url: baseURL },
      ]);
      const errors: string[] = [];
      const writes: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("request", (request) => {
        if (request.method() !== "GET" && request.url().includes("/api/"))
          writes.push(request.method());
      });
      await page.goto("/dev/components?allStates=1");
      await expect(
        page.getByRole("heading", { name: t.title, exact: true }),
      ).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute(
        "dir",
        locale === "ar" ? "rtl" : "ltr",
      );
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

      const trigger = page.getByRole("button", {
        name: t.overlays.sheet,
        exact: true,
      });
      await trigger.click();
      const dialog = page.getByRole("dialog", {
        name: t.overlays.captureTitle,
      });
      await expect(dialog).toBeVisible();
      const close = dialog.getByRole("button", { name: t.close, exact: true });
      await expect(close).toBeFocused();
      for (let count = 0; count < 6; count++) {
        await page.keyboard.press("Tab");
        expect(
          await dialog.evaluate((node) =>
            node.contains(document.activeElement),
          ),
        ).toBe(true);
      }
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(dialog).not.toBeVisible();
      await expect(trigger).toBeFocused();

      const emptyOpener = page
        .locator("#content")
        .getByRole("button", { name: t.content.emptyAction, exact: true });
      await emptyOpener.click();
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(emptyOpener).toBeFocused();

      if (testInfo.project.name === "phone") {
        await trigger.click();
        const handle = dialog.locator("[data-sheet-handle]");
        const box = await handle.boundingBox();
        if (!box) throw new Error("The phone sheet needs a drag handle.");
        const session = await context.newCDPSession(page);
        const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        await session.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [point],
        });
        await session.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ ...point, y: point.y + 100 }],
        });
        await session.send("Input.dispatchTouchEvent", {
          type: "touchEnd",
          touchPoints: [],
        });
        await expect(dialog).not.toBeVisible();
        await expect(trigger).toBeFocused();
        await session.detach();
      }

      const panelTrigger = page.getByRole("button", {
        name: t.overlays.panel,
        exact: true,
      });
      await panelTrigger.click();
      const panel = page.getByRole("dialog", { name: t.overlays.detailTitle });
      await expect(panel).toBeVisible();
      const panelBox = await panel.boundingBox();
      expect(panelBox).not.toBeNull();
      if (testInfo.project.name === "desktop") {
        expect(panelBox!.width).toBe(480);
        expect(
          locale === "en" ? panelBox!.x + panelBox!.width : panelBox!.x,
        ).toBe(locale === "en" ? 1440 : 0);
      }
      await panel.getByRole("button", { name: t.close, exact: true }).click();
      await expect(panelTrigger).toBeFocused();

      const feedback = page.locator("#overlays");
      await feedback
        .getByRole("button", { name: t.overlays.showToast, exact: true })
        .click();
      await expect(page.getByText(t.saved, { exact: true })).toBeVisible();
      await page.getByRole("button", { name: t.undo, exact: true }).click();
      await expect(page.getByText(t.restored, { exact: true })).toBeVisible();
      await page.getByRole("button", { name: t.close, exact: true }).click();
      await feedback
        .getByRole("button", { name: t.overlays.queue, exact: true })
        .click();
      await expect(page.getByText(t.saved, { exact: true })).toBeVisible();
      await expect(
        page.getByText(t.overlays.queued, { exact: true }),
      ).not.toBeVisible();
      await page.mouse.move(0, 0);
      await feedback
        .getByRole("button", { name: t.overlays.queue, exact: true })
        .focus();
      await expect(
        page.getByText(t.overlays.queued, { exact: true }),
      ).toBeVisible({ timeout: 7000 });
      await expect(
        page.getByText(t.overlays.queued, { exact: true }),
      ).not.toBeVisible({ timeout: 7000 });
      expect(errors).toEqual([]);
      expect(writes).toEqual([]);
    });
  }
}
