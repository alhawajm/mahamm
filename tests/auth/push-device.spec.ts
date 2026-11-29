import { createHash } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS } from "../../prisma/seed-data";
import { notificationActorHeader } from "../../src/lib/notifications";
import {
  browserTaskDatabase,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

const database = browserTaskDatabase("P2-05 device notifications");
const previousEndpoint = "https://push.example.invalid/previous-fixture";
const nextEndpoint = "https://push.example.invalid/current-fixture";
const publicKey = Buffer.from([4, ...Array<number>(64).fill(1)]).toString(
  "base64url",
);
const browserCalls = (page: Page) =>
  page.evaluate(
    () =>
      (window as Window & { pushFixtureCalls?: string[] }).pushFixtureCalls ??
      [],
  );
const notificationCalls = async (page: Page) =>
  (await browserCalls(page)).filter((call) => !call.startsWith("register:"));

type InstallFixtureWindow = Window & {
  mahammInstall?: unknown;
  installFixture: {
    activations: boolean[];
    initialPrevented: boolean | undefined;
    offer: () => boolean;
  };
};

async function mockInstallOffer(page: Page) {
  await page.addInitScript(() => {
    const browser = window as unknown as InstallFixtureWindow;
    const fixture: InstallFixtureWindow["installFixture"] = {
      activations: [],
      initialPrevented: undefined,
      offer() {
        const offer = Object.assign(
          new Event("beforeinstallprompt", { cancelable: true }),
          {
            prompt: async () => {
              fixture.activations.push(navigator.userActivation.isActive);
              return { outcome: "dismissed" };
            },
          },
        );
        window.dispatchEvent(offer);
        return offer.defaultPrevented;
      },
    };
    browser.installFixture = fixture;
    const bootstrap = new MutationObserver(() => {
      if (!browser.mahammInstall) return;
      bootstrap.disconnect();
      fixture.initialPrevented = fixture.offer();
    });
    bootstrap.observe(document, { childList: true, subtree: true });
  });
}

async function mockDevice(
  page: Page,
  flags: { previous?: boolean; ios?: boolean; standalone?: boolean } = {},
) {
  await page.addInitScript(
    ({
      previous,
      ios,
      standalone,
      previousEndpoint,
      nextEndpoint,
      publicKey,
    }) => {
      const logKey = "mahamm-test-push-calls";
      const calls: string[] = JSON.parse(
        sessionStorage.getItem(logKey) ?? "[]",
      );
      (window as Window & { pushFixtureCalls?: string[] }).pushFixtureCalls =
        calls;
      function record(action: string) {
        calls.push(action);
        sessionStorage.setItem(logKey, JSON.stringify(calls));
      }
      if (ios) {
        Object.defineProperty(navigator, "userAgent", {
          value: "Mozilla/5.0 (iPhone) Safari/605.1.15",
        });
        Object.defineProperty(navigator, "standalone", { value: standalone });
      }
      const key = Uint8Array.from(atob(publicKey), (char) =>
        char.charCodeAt(0),
      );
      let subscription: ReturnType<typeof deviceSubscription> | null = previous
        ? deviceSubscription(previousEndpoint)
        : null;
      function deviceSubscription(endpoint: string) {
        return {
          endpoint,
          options: { applicationServerKey: key.buffer },
          toJSON: () => ({
            endpoint,
            expirationTime: null,
            keys: { p256dh: "fixture-p256dh", auth: "fixture-auth" },
          }),
          unsubscribe: async () => {
            record("unsubscribe");
            subscription = null;
            return true;
          },
        };
      }
      let registered = Boolean(previous);
      let permission: NotificationPermission = previous ? "granted" : "default";
      Object.defineProperty(window, "Notification", {
        configurable: true,
        value: {
          get permission() {
            return permission;
          },
        },
      });
      Object.defineProperty(window, "PushManager", {
        configurable: true,
        value: class {},
      });
      const worker = {
        active: { scriptURL: `${location.origin}/sw.js` },
        getNotifications: async () => [
          {
            close: () => {
              record("close");
            },
          },
        ],
        pushManager: {
          getSubscription: async () => subscription,
          subscribe: async ({
            userVisibleOnly,
            applicationServerKey,
          }: PushSubscriptionOptionsInit) => {
            record(
              `subscribe:${navigator.userActivation.isActive}:${userVisibleOnly}:${applicationServerKey instanceof ArrayBuffer && applicationServerKey.byteLength}`,
            );
            permission = "granted";
            subscription = deviceSubscription(nextEndpoint);
            return subscription;
          },
        },
      };
      Object.defineProperty(navigator, "serviceWorker", {
        configurable: true,
        value: Object.assign(new EventTarget(), {
          getRegistration: async () => (registered ? worker : undefined),
          register: async (url: string, options: RegistrationOptions) => {
            record(`register:${url}:${options.scope}`);
            registered = true;
            return worker;
          },
          ready: Promise.resolve(worker),
        }),
      });
    },
    {
      previous: false,
      ios: false,
      standalone: false,
      ...flags,
      previousEndpoint,
      nextEndpoint,
      publicKey,
    },
  );
}

async function mockDelivery(page: Page) {
  const events: {
    method: string;
    actor: string | undefined;
    body: unknown;
    fingerprint: string | null;
  }[] = [];
  let linked = false;
  let testStatus = 200;
  await page.route(
    /\/api\/push\/subscription(?:\?.*|\/test)?$/,
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();
      const fingerprint = url.searchParams.get("fingerprint");
      events.push({
        method,
        actor: request.headers()[notificationActorHeader],
        body: method === "GET" ? null : request.postDataJSON(),
        fingerprint,
      });
      if (method === "GET") {
        const registered =
          linked &&
          createHash("sha256").update(nextEndpoint).digest("hex") ===
            fingerprint;
        await route.fulfill({
          json: fingerprint ? { publicKey, registered } : { publicKey },
        });
      } else if (url.pathname.endsWith("/test")) {
        await route.fulfill({
          status: testStatus,
          json:
            testStatus === 200
              ? { ok: true }
              : { error: { code: "NOT_FOUND" } },
        });
      } else {
        linked = method === "POST";
        await route.fulfill({ json: { ok: true } });
      }
    },
  );
  return {
    events,
    expire: () => {
      testStatus = 404;
      linked = false;
    },
  };
}

test.beforeAll(() => seedDatabase(database));
test.afterAll(() => database.$disconnect());

for (const locale of ["en", "ar"] as const) {
  const copy = locale === "ar" ? ar : en;
  const persona = locale === "ar" ? "huda" : "ali";
  const id = SEED_IDS.users[persona];
  const theme = locale === "ar" ? "DARK" : "LIGHT";
  const viewport =
    locale === "ar"
      ? { width: 375, height: 844 }
      : { width: 1440, height: 900 };

  test(`${locale}: Settings resets another device association, opts in from a gesture and sends a test`, async ({
    page,
  }) => {
    const profile = await database.user.findUniqueOrThrow({
      where: { id },
      select: { theme: true },
    });
    await database.user.update({ where: { id }, data: { theme } });
    try {
      await page.setViewportSize(viewport);
      await mockDevice(page, {
        previous: true,
        ios: locale === "ar",
        standalone: true,
      });
      const delivery = await mockDelivery(page);
      await signInTaskPersona(page.request, persona);
      await page.goto("/settings");
      const device = page.getByRole("region", { name: copy.Push.title });
      await expect(device.getByText(copy.Push.differentSetup)).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute(
        "dir",
        locale === "ar" ? "rtl" : "ltr",
      );
      await expect(page.locator("html")).toHaveAttribute(
        "data-theme",
        theme.toLowerCase(),
      );
      expect(await notificationCalls(page)).toEqual([]);
      expect(delivery.events).toContainEqual({
        method: "GET",
        actor: id,
        body: null,
        fingerprint: createHash("sha256")
          .update(previousEndpoint)
          .digest("hex"),
      });
      await device
        .getByRole("button", { name: copy.Push.reset })
        .press("Enter");
      await expect(
        device.getByRole("button", { name: copy.Push.enable }),
      ).toBeEnabled();
      expect(await notificationCalls(page)).toEqual(["unsubscribe", "close"]);
      expect(delivery.events.every(({ method }) => method === "GET")).toBe(
        true,
      );

      await device
        .getByRole("button", { name: copy.Push.enable })
        .press("Enter");
      await expect(device.getByText(copy.Push.enabled)).toBeVisible();
      expect(await browserCalls(page)).toContain("subscribe:true:true:65");
      expect(delivery.events).toContainEqual({
        method: "POST",
        actor: id,
        fingerprint: null,
        body: {
          endpoint: nextEndpoint,
          expirationTime: null,
          keys: { p256dh: "fixture-p256dh", auth: "fixture-auth" },
        },
      });
      const findings = await new AxeBuilder({ page })
        .include("[data-push-device]")
        .analyze();
      expect(
        findings.violations
          .filter(({ impact }) => impact === "serious" || impact === "critical")
          .map(({ id: rule }) => rule),
      ).toEqual([]);
      await device.getByRole("button", { name: copy.Push.test }).press("Enter");
      await expect(device.getByText(copy.Push.testAccepted)).toBeVisible();

      if (locale === "en") {
        await device
          .getByRole("button", { name: copy.Push.disable })
          .press("Enter");
        await expect(
          device.getByRole("button", { name: copy.Push.enable }),
        ).toBeEnabled();
        const removal = {
          method: "DELETE",
          actor: id,
          body: { endpoint: nextEndpoint },
          fingerprint: null,
        };
        expect(delivery.events).toContainEqual(removal);

        await device
          .getByRole("button", { name: copy.Push.enable })
          .press("Enter");
        await expect(device.getByText(copy.Push.enabled)).toBeVisible();
        await page.locator("#account-menu-trigger").press("Enter");
        await page.locator("#shell-sign-out").press("Enter");
        await expect(page).toHaveURL(/\/sign-in$/, { timeout: 20_000 });
        const calls = await browserCalls(page);
        expect(
          calls.filter((call) => call === "subscribe:true:true:65"),
        ).toHaveLength(2);
        expect(calls.slice(-2).sort()).toEqual(["close", "unsubscribe"]);
        expect(
          delivery.events.filter(({ method }) => method === "DELETE"),
        ).toEqual([removal, removal]);
      } else {
        delivery.expire();
        await device
          .getByRole("button", { name: copy.Push.test })
          .press("Enter");
        await expect(device.getByRole("alert")).toHaveText(copy.Push.expired);
        await expect(
          device.getByRole("button", { name: copy.Push.enable }),
        ).toBeEnabled();
      }
    } finally {
      await database.user.update({ where: { id }, data: profile });
    }
  });

  test(`${locale}: Welcome keeps device setup optional`, async ({ page }) => {
    const profile = await database.user.findUniqueOrThrow({
      where: { id },
      select: { onboardedAt: true, theme: true },
    });
    await database.user.update({
      where: { id },
      data: { onboardedAt: null, theme },
    });
    try {
      await page.setViewportSize(viewport);
      await mockDevice(page, { ios: locale === "ar" });
      const delivery = await mockDelivery(page);
      await signInTaskPersona(page.request, persona);
      await page.goto("/welcome");
      const next = page.getByRole("button", { name: copy.Onboarding.continue });
      await expect(next).toBeEnabled();
      await next.press("Enter");
      await expect(
        page.getByText(copy.Onboarding.themeDescription),
      ).toBeVisible();
      await expect(next).toBeEnabled();
      await next.press("Enter");
      await expect(
        page.getByText(copy.Onboarding.firstTaskDescription),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: copy.Onboarding.installApp }),
      ).toHaveCount(0);
      const device = page.getByRole("region", { name: copy.Push.title });
      if (locale === "ar") {
        await expect(device.getByText(copy.Push.homeScreen)).toBeVisible();
        expect(await browserCalls(page)).toEqual([]);
        expect(delivery.events).toEqual([]);
      } else {
        await expect(
          device.getByRole("button", { name: copy.Push.enable }),
        ).toBeEnabled();
        expect(await browserCalls(page)).toEqual(["register:/sw.js:/"]);
      }
      await page
        .getByRole("button", { name: copy.Onboarding.finish })
        .press("Enter");
      await expect(page).toHaveURL(/\/$/, { timeout: 20_000 });
      expect(await browserCalls(page)).not.toContain("subscribe:true:true:65");
    } finally {
      await database.user.update({ where: { id }, data: profile });
    }
  });

  test(`${locale}: Welcome defers the browser install offer until step three`, async ({
    page,
  }) => {
    const profile = await database.user.findUniqueOrThrow({
      where: { id },
      select: { onboardedAt: true, theme: true },
    });
    await database.user.update({
      where: { id },
      data: { onboardedAt: null, theme },
    });
    try {
      await page.setViewportSize(viewport);
      await mockInstallOffer(page);
      await mockDevice(page);
      await page.route("**/api/push/subscription", (route) =>
        route.fulfill({ json: { publicKey: null } }),
      );
      await signInTaskPersona(page.request, persona);
      await page.goto("/welcome");
      const install = page.getByRole("button", {
        name: copy.Onboarding.installApp,
      });
      const next = page.getByRole("button", { name: copy.Onboarding.continue });
      await expect(next).toBeEnabled();
      expect(
        await page.evaluate(
          () =>
            (window as unknown as InstallFixtureWindow).installFixture
              .initialPrevented,
        ),
      ).toBe(true);
      await expect(install).toHaveCount(0);
      await next.press("Enter");
      await expect(
        page.getByText(copy.Onboarding.themeDescription),
      ).toBeVisible();
      await expect(install).toHaveCount(0);
      await next.press("Enter");
      await expect(install).toBeVisible();
      const day = page.getByRole("button", { name: copy.Onboarding.finish });
      await expect(day).toBeEnabled();
      await expect(
        page.getByRole("button", { name: copy.Onboarding.skip }),
      ).toBeEnabled();
      expect(
        await page.evaluate(
          () =>
            (window as unknown as InstallFixtureWindow).installFixture
              .activations,
        ),
      ).toEqual([]);

      await install.press("Enter");
      await expect(install).toHaveCount(0);
      await expect(day).toBeFocused();
      expect(
        await page.evaluate(
          () =>
            (window as unknown as InstallFixtureWindow).installFixture
              .activations,
        ),
      ).toEqual([true]);

      await page.evaluate(() =>
        (window as unknown as InstallFixtureWindow).installFixture.offer(),
      );
      await expect(install).toBeVisible();
      await page.evaluate((useStandalone) => {
        if (useStandalone) {
          Object.defineProperty(navigator, "standalone", { value: true });
          (window as unknown as InstallFixtureWindow).installFixture.offer();
        } else {
          window.dispatchEvent(new Event("appinstalled"));
        }
      }, locale === "ar");
      await expect(install).toHaveCount(0);
    } finally {
      await database.user.update({ where: { id }, data: profile });
    }
  });
}
