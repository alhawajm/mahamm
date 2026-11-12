import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator } from "@playwright/test";

import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };

async function expectTouchTarget(control: Locator) {
  const box = await control.boundingBox();
  expect(box).not.toBeNull();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
}

for (const locale of ["en", "ar"] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`${locale} / ${theme}: controls retain accessible states and keyboard behavior`, async ({
      baseURL,
      context,
      page,
    }) => {
      if (!baseURL)
        throw new Error("Gallery controls need an explicit origin.");
      const origin = new URL(baseURL).origin;
      const t = (locale === "ar" ? ar : en).Ui;
      const direction = locale === "ar" ? "rtl" : "ltr";
      await context.addCookies([
        { name: "NEXT_LOCALE", value: locale, url: origin },
        { name: "MAHAMM_THEME", value: theme, url: origin },
      ]);
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const response = await page.goto("/dev/components?allStates=1");
      expect(response?.status()).toBe(200);
      await expect(page.locator("#task-title")).toHaveAttribute("dir", "auto");
      await expect(page.locator("#task-notes")).toHaveAttribute("dir", "auto");
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.locator("html")).toHaveAttribute("dir", direction);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      const actions = page.locator("#actions");
      const standardButton = (name: string) =>
        actions
          .getByRole("button", { name, exact: true })
          .and(page.locator('button:not([data-testid="loading-demo"])'));

      await test.step("buttons preserve names, loading geometry and focus", async () => {
        for (const name of [
          t.button.primary,
          t.button.secondary,
          t.button.ghost,
          t.button.danger,
          t.button.small,
          t.button.medium,
          t.button.large,
        ]) {
          await expectTouchTarget(standardButton(name));
        }
        const disabled = actions.getByRole("button", {
          name: t.states.disabled,
          exact: true,
        });
        await expect(disabled).toBeDisabled();
        const loading = actions.getByRole("button", {
          name: t.button.loading,
          exact: true,
        });
        await expect(loading).toBeDisabled();
        await expect(loading).toHaveAttribute("aria-busy", "true");
        await expect(loading).toHaveAccessibleName(t.button.loading);
        await expectTouchTarget(loading);
        const content = await loading.locator("span").first().boundingBox();
        expect(content?.width).toBeGreaterThan(0);
        expect((await loading.boundingBox())?.width).toBe(content?.width);

        const demo = actions.getByTestId("loading-demo");
        const before = await demo.boundingBox();
        const busy = actions.getByRole("checkbox", {
          name: t.states.loading,
          exact: true,
        });
        await busy.focus();
        await page.keyboard.press("Space");
        await expect(demo).toBeDisabled();
        await expect(demo).toHaveAttribute("aria-busy", "true");
        await expect(demo).toHaveAccessibleName(t.button.secondary);
        const during = await demo.boundingBox();
        expect(during?.width).toBe(before?.width);
        expect(during?.height).toBe(before?.height);
        await page.keyboard.press("Space");
        await expect(demo).toBeEnabled();

        const primary = actions.getByRole("button", {
          name: t.button.primary,
          exact: true,
        });
        await primary.focus();
        await page.keyboard.press("Tab");
        const secondary = standardButton(t.button.secondary);
        await expect(secondary).toBeFocused();
        expect(
          await secondary.evaluate((element) => {
            const style = getComputedStyle(element);
            return (
              element.matches(":focus-visible") &&
              style.outlineStyle !== "none" &&
              parseFloat(style.outlineWidth) >= 2
            );
          }),
        ).toBe(true);
      });

      await test.step("field labels, helper/error associations and editing", async () => {
        const title = actions.getByRole("textbox", {
          name: t.field.title,
          exact: true,
        });
        await expect(title).toHaveAccessibleDescription(t.field.helper);
        await expect(title).toHaveAttribute(
          "aria-describedby",
          "task-title-description",
        );
        await title.fill(t.content.sampleTitle);
        await expect(title).toHaveValue(t.content.sampleTitle);
        await expectTouchTarget(title);
        const invalid = actions.getByRole("textbox", {
          name: t.states.error,
          exact: true,
        });
        await expect(invalid).toHaveAttribute("aria-invalid", "true");
        await expect(invalid).toHaveAccessibleDescription(t.field.error);
        await expect(page.locator("#invalid-title-description")).toHaveText(
          t.field.error,
        );
        const notes = actions.getByRole("textbox", {
          name: t.field.notes,
          exact: true,
        });
        await notes.fill(t.content.cardDescription);
        await expect(notes).toHaveValue(t.content.cardDescription);
        await expect(
          actions.getByRole("textbox", {
            name: t.states.disabled,
            exact: true,
          }),
        ).toBeDisabled();
        await expect(page.locator("#disabled-select")).toBeDisabled();
        await expect(page.locator("#disabled-combobox")).toBeDisabled();
      });

      await test.step("Select supports keyboard choice, direction and returned focus", async () => {
        const select = page.locator("#project-select");
        await expect(select).toHaveAccessibleName(t.field.project);
        await expectTouchTarget(select);
        await select.focus();
        await page.keyboard.press("Space");
        const listbox = page.getByRole("listbox");
        await expect(listbox).toBeVisible();
        await expect(listbox).toHaveCSS("direction", direction);
        await page.keyboard.press("End");
        const focused = listbox.locator("[data-highlighted]");
        await expect(focused).toBeFocused();
        await expect(focused).toHaveCSS("outline-style", "solid");
        await expect(focused).toHaveCSS("outline-width", "2px");
        await page.keyboard.press("Enter");
        await expect(listbox).toBeHidden();
        await expect(select).toHaveText(t.projects.operations);
        await expect(select).toBeFocused();
      });

      await test.step("Combobox searches, announces empty results and restores keyboard focus", async () => {
        const trigger = page.locator("#project-combobox");
        await expect(trigger).toHaveAccessibleName(t.field.search);
        await expectTouchTarget(trigger);
        await trigger.focus();
        await page.keyboard.press("ArrowDown");
        const popup = page.getByRole("dialog", {
          name: t.field.search,
          exact: true,
        });
        await expect(popup).toBeVisible();
        await expect(popup).toHaveCSS("direction", direction);
        const search = popup.getByRole("combobox", {
          name: t.field.search,
          exact: true,
        });
        await expect(search).toBeFocused();
        const accessibility = await new AxeBuilder({ page })
          .include('[role="dialog"]')
          .analyze();
        expect(accessibility.violations).toEqual([]);
        await search.fill(t.projects.launch);
        await expect(popup.getByRole("option")).toHaveCount(1);
        await expect(popup.getByRole("option")).toHaveText(t.projects.launch);
        await page.keyboard.press("ArrowDown");
        await page.keyboard.press("Enter");
        await expect(popup).toBeHidden();
        await expect(trigger).toHaveText(t.projects.launch);
        await expect(trigger).toBeFocused();
        await expect(page.locator("#project-select")).toHaveText(
          t.projects.launch,
        );
        await page.keyboard.press("Enter");
        await expect(popup).toBeVisible();
        await search.fill("zzzz-ui-kit-no-match");
        await expect(
          popup.getByText(t.field.empty, { exact: true }),
        ).toBeVisible();
        await expect(popup.getByRole("option")).toHaveCount(0);
        await page.keyboard.press("Escape");
        await expect(popup).toBeHidden();
        await expect(trigger).toBeFocused();
      });

      await test.step("checkboxes, switch, radios and removable chip work by keyboard", async () => {
        const selection = page.locator("#selection");
        const check = selection.getByRole("checkbox", {
          name: t.selection.check,
          exact: true,
        });
        await expect(check).toBeChecked();
        await expectTouchTarget(check);
        await check.focus();
        await page.keyboard.press("Space");
        await expect(check).not.toBeChecked();
        await page.keyboard.press("Space");
        await expect(check).toBeChecked();
        await expect(
          selection.getByRole("checkbox", {
            name: t.selection.mixed,
            exact: true,
          }),
        ).toHaveAttribute("aria-checked", "mixed");
        await expect(
          selection.getByRole("checkbox", {
            name: t.states.disabled,
            exact: true,
          }),
        ).toBeDisabled();
        const toggle = selection.getByRole("switch", {
          name: t.selection.switch,
          exact: true,
        });
        await expect(toggle).not.toBeChecked();
        await expectTouchTarget(toggle);
        await toggle.focus();
        await page.keyboard.press("Space");
        await expect(toggle).toBeChecked();
        await expect(
          selection.getByRole("switch", {
            name: t.states.disabled,
            exact: true,
          }),
        ).toBeDisabled();
        const group = selection.getByRole("radiogroup", {
          name: t.selection.radio,
          exact: true,
        });
        await expect(group).toHaveAttribute("dir", direction);
        const team = group.getByRole("radio", {
          name: t.selection.team,
          exact: true,
        });
        const privateChoice = group.getByRole("radio", {
          name: t.selection.private,
          exact: true,
        });
        await expect(team).toBeChecked();
        await team.focus();
        // Radix selects on deferred focus while the arrow key is held.
        await page.keyboard.down("ArrowDown");
        try {
          await expect(privateChoice).toBeFocused();
          await expect(privateChoice).toBeChecked();
        } finally {
          await page.keyboard.up("ArrowDown");
        }
        await page.keyboard.down("ArrowUp");
        try {
          await expect(team).toBeChecked();
        } finally {
          await page.keyboard.up("ArrowUp");
        }
        const disabledRadios = selection
          .getByRole("radiogroup", {
            name: t.states.disabled,
            exact: true,
          })
          .getByRole("radio");
        await expect(disabledRadios).toHaveCount(2);
        for (const radio of await disabledRadios.all()) {
          await expect(radio).toBeDisabled();
        }
        const remove = selection.getByRole("button", {
          name: t.selection.remove,
          exact: true,
        });
        await expectTouchTarget(remove);
        await remove.focus();
        await page.keyboard.press("Enter");
        await expect(remove).toHaveCount(0);
      });
      expect(errors).toEqual([]);
    });
  }
}
