import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, test, vi } from "vitest";

const source = readFileSync(
  new URL("../../public/sw.js", import.meta.url),
  "utf8",
);
const origin = "https://mahamm.example.invalid";
const token = "signed-one-use-token";
const recipientId = "actor-1";
const basePayload = {
  title: "Mahamm reminder",
  body: "A task needs a decision",
  lang: "en",
  href: "/tasks/task-1",
  recipientId,
};
type Handler = (event: unknown) => void;
type WindowClient = {
  url: string;
  focused: boolean;
  focus: ReturnType<typeof vi.fn>;
  navigate: ReturnType<typeof vi.fn>;
};

function windowClient(path = "/", focused = false): WindowClient {
  const client: WindowClient = {
    url: new URL(path, origin).href,
    focused,
    focus: vi.fn(async () => client),
    navigate: vi.fn(async (href: string) => {
      client.url = href;
      return client;
    }),
  };
  return client;
}

function worker(maxActions: number | undefined = 2) {
  const handlers = new Map<string, Handler>();
  const timers: (() => void)[] = [];
  const showNotification = vi
    .fn<(title: string, options: Record<string, unknown>) => Promise<void>>()
    .mockResolvedValue(undefined);
  const matchAll = vi.fn(async (): Promise<WindowClient[]> => []);
  const openWindow = vi
    .fn<(href: string) => Promise<null>>()
    .mockResolvedValue(null);
  const accountRequest = vi
    .fn<(url: string, options: RequestInit) => Promise<{ status: number }>>()
    .mockResolvedValue({ status: 200 });
  const actionRequest = vi
    .fn<
      (
        url: string,
        options: RequestInit,
      ) => Promise<{
        ok: boolean;
        json(): Promise<{ ok: boolean }>;
      }>
    >()
    .mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
  const fetch = (url: string, options: RequestInit) =>
    (options.method === "GET" ? accountRequest : actionRequest)(url, options);
  const setTimeout = vi.fn<(callback: () => void, delay: number) => number>(
    (callback) => {
      timers.push(callback);
      return timers.length;
    },
  );
  const clearTimeout = vi.fn();
  runInNewContext(source, {
    self: {
      location: { origin },
      registration: { showNotification },
      clients: { matchAll, openWindow },
      addEventListener: (type: string, handler: Handler) =>
        handlers.set(type, handler),
    },
    Notification: { maxActions },
    URL,
    AbortController,
    fetch,
    setTimeout,
    clearTimeout,
  });
  function dispatch(type: string, value: Record<string, unknown>) {
    let pending: Promise<unknown> | undefined;
    const waitUntil = vi.fn((result: Promise<unknown>) => {
      pending = result;
    });
    handlers.get(type)?.({ ...value, waitUntil });
    expect(waitUntil).toHaveBeenCalledOnce();
    return pending!;
  }
  async function push(value: unknown = basePayload) {
    await dispatch("push", { data: { json: () => value } });
    return showNotification.mock.calls.at(-1)![1];
  }
  function click(data: unknown, action = "") {
    const close = vi.fn();
    const pending = dispatch("notificationclick", {
      action,
      notification: { data, close },
    });
    expect(close).toHaveBeenCalledOnce();
    return pending;
  }
  return {
    handlers,
    timers,
    showNotification,
    matchAll,
    openWindow,
    accountRequest,
    actionRequest,
    setTimeout,
    clearTimeout,
    dispatch,
    push,
    click,
  };
}

const staleActions = [
  { action: "BLOCK", title: "Blocked", token: "unused-block-token" },
  { action: "DONE", title: "Done", token },
  { action: "STILL_ON_IT", title: "Still on it", token },
];

describe("visible push delivery", () => {
  test("installs push and click handlers without fetch/caching interception", () => {
    expect([...worker().handlers.keys()]).toEqual([
      "push",
      "notificationclick",
      "sync",
    ]);
  });

  test.each(["en", "ar"])(
    "shows %s copy with the app icon and reading direction",
    async (lang) => {
      const harness = worker();
      const options = await harness.push({
        ...basePayload,
        lang,
        tag: "notice-1",
      });
      expect(harness.showNotification.mock.calls[0][0]).toBe(basePayload.title);
      expect(options).toMatchObject({
        body: basePayload.body,
        icon: "/icons/icon-192.png",
        lang,
        dir: lang === "ar" ? "rtl" : "ltr",
        tag: "notice-1",
      });
      expect(options.data).toEqual({
        href: `${origin}/tasks/task-1`,
        recipientId,
        actions: [],
      });
    },
  );

  test.each([
    null,
    [],
    {},
    { ...basePayload, title: "" },
    { ...basePayload, body: null },
    { ...basePayload, lang: "fr" },
    { ...basePayload, recipientId: undefined },
    { ...basePayload, recipientId: "actor: invalid" },
    { ...basePayload, recipientId: "a".repeat(151) },
  ])(
    "malformed payload %j produces a visible brand-only fallback",
    async (payload) => {
      const harness = worker();
      const options = await harness.push(payload);
      expect(harness.showNotification.mock.calls[0][0]).toBe("Mahamm · مهام");
      expect(options).toMatchObject({
        body: "",
        lang: "en",
        dir: "ltr",
        data: { href: `${origin}/`, actions: [] },
      });
      expect(harness.accountRequest).not.toHaveBeenCalled();
    },
  );

  test("missing or invalid JSON still displays a notification", async () => {
    const harness = worker();
    await harness.dispatch("push", {});
    await harness.dispatch("push", {
      data: {
        json: () => {
          throw new Error("Invalid JSON");
        },
      },
    });
    expect(harness.showNotification).toHaveBeenCalledTimes(2);
  });

  test("bounds displayed content without retaining arbitrary payload fields", async () => {
    const harness = worker();
    const options = await harness.push({
      ...basePayload,
      title: "t".repeat(300),
      body: "b".repeat(2_000),
      tag: "g".repeat(300),
      secret: "never-store",
    });
    expect(harness.showNotification.mock.calls[0][0]).toHaveLength(200);
    expect(options.body).toHaveLength(1_000);
    expect(options.tag).toHaveLength(200);
    expect(JSON.stringify(options)).not.toContain("never-store");
  });

  test.each([0, 1, 2, 3])(
    "fits platform maximum %i and prioritizes the two direct actions",
    async (maximum) => {
      const options = await worker(maximum).push({
        ...basePayload,
        actions: staleActions,
      });
      const expected = ["STILL_ON_IT", "DONE", "BLOCK"].slice(0, maximum);
      expect(
        (options.actions as { action: string }[] | undefined)?.map(
          ({ action }) => action,
        ) ?? [],
      ).toEqual(expected);
      expect(
        (options.data as { actions: { action: string }[] }).actions.map(
          ({ action }) => action,
        ),
      ).toEqual(expected);
      expect(JSON.stringify(options.actions ?? [])).not.toContain(token);
      expect(JSON.stringify(options)).not.toContain("unused-block-token");
    },
  );

  test("unknown platform action support falls back to task navigation", async () => {
    const options = await worker(Number.NaN).push({
      ...basePayload,
      actions: staleActions,
    });
    expect(options.actions).toBeUndefined();
    expect(options.data).toEqual({
      href: `${origin}/tasks/task-1`,
      recipientId,
      actions: [],
    });
  });

  test("rejects malformed, unknown, duplicate and overlong action entries", async () => {
    const options = await worker(8).push({
      ...basePayload,
      actions: [
        null,
        {},
        { action: "UNKNOWN", title: "Unknown" },
        { action: "DONE", title: "Done" },
        { action: "STILL_ON_IT", title: "", token },
        {
          action: "STILL_ON_IT",
          title: "Still on it",
          token: "x".repeat(2_049),
        },
        { action: "DONE", title: "Valid", token },
        { action: "DONE", title: "Duplicate", token: "other" },
      ],
    });
    expect(options.actions).toEqual([{ action: "DONE", title: "Valid" }]);
  });

  test("actions are absent on non-task navigation", async () => {
    const options = await worker().push({
      ...basePayload,
      href: "/settings",
      actions: staleActions,
    });
    expect(options.actions).toBeUndefined();
  });

  test("a platform action rejection retries with a body-click-only notification", async () => {
    const harness = worker();
    harness.showNotification.mockRejectedValueOnce(
      new Error("Actions unsupported"),
    );
    const options = await harness.push({
      ...basePayload,
      actions: staleActions,
    });
    expect(harness.showNotification).toHaveBeenCalledTimes(2);
    expect(options.actions).toEqual([]);
    expect(options.data).toEqual({
      href: `${origin}/tasks/task-1`,
      recipientId,
      actions: [],
    });
  });
});

describe("notification account isolation", () => {
  test("uses the current session to show a test notice that opens Settings", async () => {
    const harness = worker();
    const options = await harness.push({
      ...basePayload,
      title: "Mahamm",
      body: "Notifications are working on this device.",
      href: "/settings",
    });
    expect(options.body).toBe("Notifications are working on this device.");
    await harness.click(options.data);
    expect(harness.accountRequest).toHaveBeenCalledTimes(2);
    for (const [url, request] of harness.accountRequest.mock.calls) {
      expect(url).toBe(`${origin}/api/push/subscription`);
      expect(request).toMatchObject({
        method: "GET",
        mode: "same-origin",
        credentials: "same-origin",
        redirect: "error",
        cache: "no-store",
        headers: { "x-mahamm-notification-actor": recipientId },
      });
      expect(request.signal).toBeInstanceOf(AbortSignal);
    }
    expect(harness.openWindow).toHaveBeenCalledWith(`${origin}/settings`);
    expect(harness.actionRequest).not.toHaveBeenCalled();
  });

  test.each([403, 500, "offline"])(
    "suppresses notice details when the account check returns %s",
    async (outcome) => {
      const harness = worker();
      if (typeof outcome === "number")
        harness.accountRequest.mockResolvedValue({ status: outcome });
      else harness.accountRequest.mockRejectedValue(new Error("Offline"));
      const options = await harness.push({
        ...basePayload,
        tag: "notice-1",
        actions: staleActions,
      });
      expect(harness.showNotification.mock.calls[0][0]).toBe("Mahamm · مهام");
      expect(options.body).toBe("");
      expect(options.actions).toBeUndefined();
      expect(options.tag).toBeUndefined();
      expect(options.data).toEqual({ href: `${origin}/`, actions: [] });
    },
  );

  test("can show and apply a signed action after the recipient's session expires", async () => {
    const harness = worker();
    harness.accountRequest.mockResolvedValue({ status: 401 });
    const options = await harness.push({
      ...basePayload,
      actions: staleActions,
    });
    expect(options.body).toBe(basePayload.body);
    await harness.click(options.data, "DONE");
    expect(harness.accountRequest).toHaveBeenCalledTimes(2);
    expect(harness.actionRequest).toHaveBeenCalledOnce();
    expect(harness.openWindow).not.toHaveBeenCalled();
  });

  test.each([403, "offline"])(
    "opens My Day when an old notification's account check returns %s",
    async (outcome) => {
      const harness = worker();
      const options = await harness.push({
        ...basePayload,
        actions: staleActions,
      });
      expect(options.body).toBe(basePayload.body);
      if (typeof outcome === "number")
        harness.accountRequest.mockResolvedValue({ status: outcome });
      else harness.accountRequest.mockRejectedValue(new Error("Offline"));
      const client = windowClient("/settings", true);
      harness.matchAll.mockResolvedValue([client]);
      await harness.click(options.data, "DONE");
      expect(harness.accountRequest).toHaveBeenCalledTimes(2);
      expect(harness.actionRequest).not.toHaveBeenCalled();
      expect(client.navigate).toHaveBeenCalledWith(`${origin}/`);
      expect(client.focus).toHaveBeenCalledOnce();
    },
  );

  test("opens My Day for a legacy action without an account", async () => {
    const harness = worker();
    await harness.click(
      { href: "/tasks/task-1", actions: [{ action: "DONE", token }] },
      "DONE",
    );
    expect(harness.accountRequest).not.toHaveBeenCalled();
    expect(harness.actionRequest).not.toHaveBeenCalled();
    expect(harness.openWindow).toHaveBeenCalledWith(`${origin}/`);
  });

  test("an account check that times out still shows a generic notification", async () => {
    const harness = worker();
    harness.accountRequest.mockImplementationOnce(async (_url, options) => {
      await new Promise<void>((_resolve, reject) =>
        options.signal!.addEventListener("abort", () =>
          reject(new Error("Aborted")),
        ),
      );
      throw new Error("Unreachable after abort");
    });
    const pending = harness.push();
    harness.timers[0]();
    const options = await pending;
    expect(options.body).toBe("");
    expect(options.data).toEqual({ href: `${origin}/`, actions: [] });
    expect(harness.setTimeout).toHaveBeenCalledWith(
      expect.any(Function),
      5_000,
    );
    expect(harness.clearTimeout).toHaveBeenCalledOnce();
  });
});

describe("safe notification navigation", () => {
  test.each([
    "/",
    "/?digest=open#daily-digest",
    "/tasks/task-1",
    "/inbox",
    "/inbox?tab=received",
    "/inbox?tab=received&task=task-1",
    "/inbox?tab=sent&task=task-1",
    "/settings",
    "/settings#settings-notifications",
    "/settings/admin",
    "/settings/admin/users",
    "/settings/admin/departments",
    "/settings/invitations",
  ])("opens an allowed internal target %s", async (href) => {
    const harness = worker();
    await harness.click({ href, recipientId });
    expect(harness.openWindow).toHaveBeenCalledWith(new URL(href, origin).href);
  });

  test.each([
    "https://evil.invalid/tasks/task-1",
    "//evil.invalid/tasks/task-1",
    "javascript:alert(1)",
    "data:text/html,anything",
    "https://user:password@mahamm.example.invalid/tasks/task-1",
    "/api/tasks/task-1",
    "/api/auth/signout",
    "/tasks/one/more",
    "/tasks/%2fapi%2fauth",
    "/tasks/%5cother",
    "/tasks/%00",
    "/tasks/%ZZ",
    "/tasks/task-1?token=secret",
    "/tasks/task-1?intent=block&intent=block",
    "/tasks/task-1#secret",
    "/inbox?tab=anything",
    "/inbox?task=",
    "/inbox?redirect=https://evil.invalid",
    "/?digest=anything",
    "/?token=secret",
    "/#anything",
    "/settings?token=secret",
    "/settings#v1.secret",
    "/settings/unknown",
    "/tasks/task-1\n",
  ])("rejects untrusted destination %s", async (href) => {
    const harness = worker();
    await harness.click({ href, recipientId });
    expect(harness.openWindow).toHaveBeenCalledWith(`${origin}/`);
    const options = await harness.push({ ...basePayload, href });
    expect(options.data).toEqual({ href: `${origin}/`, actions: [] });
  });

  test("focuses an already-open exact target without navigating another draft", async () => {
    const harness = worker();
    const other = windowClient("/", true);
    const exact = windowClient("/tasks/task-1");
    harness.matchAll.mockResolvedValue([other, exact]);
    await harness.click({ href: "/tasks/task-1", recipientId });
    expect(exact.focus).toHaveBeenCalledOnce();
    expect(exact.navigate).not.toHaveBeenCalled();
    expect(other.navigate).not.toHaveBeenCalled();
    expect(harness.matchAll).toHaveBeenCalledWith({
      type: "window",
      includeUncontrolled: true,
    });
    expect(harness.openWindow).not.toHaveBeenCalled();
  });

  test("navigates and focuses an existing same-origin window", async () => {
    const harness = worker();
    const client = windowClient("/settings", true);
    harness.matchAll.mockResolvedValue([
      windowClient("https://other.invalid/"),
      windowClient("/api/auth/callback/microsoft-entra-id"),
      client,
    ]);
    await harness.click({ href: "/tasks/task-1", recipientId });
    expect(client.navigate).toHaveBeenCalledWith(`${origin}/tasks/task-1`);
    expect(client.focus).toHaveBeenCalledOnce();
    expect(harness.openWindow).not.toHaveBeenCalled();
  });

  test("prefers a personal workspace tab when the TV presentation is focused", async () => {
    const harness = worker();
    const presentation = windowClient("/review/present", true);
    const workspace = windowClient("/my-tasks");
    harness.matchAll.mockResolvedValue([presentation, workspace]);
    await harness.click({ href: "/tasks/task-1", recipientId });
    expect(presentation.navigate).not.toHaveBeenCalled();
    expect(presentation.focus).not.toHaveBeenCalled();
    expect(workspace.navigate).toHaveBeenCalledWith(`${origin}/tasks/task-1`);
    expect(workspace.focus).toHaveBeenCalledOnce();
    expect(harness.openWindow).not.toHaveBeenCalled();
  });

  test("opens a separate window when only the TV presentation is open", async () => {
    const harness = worker();
    const presentation = windowClient("/review/present/?from=meeting", true);
    harness.matchAll.mockResolvedValue([presentation]);
    await harness.click({ href: "/tasks/task-1", recipientId });
    expect(presentation.navigate).not.toHaveBeenCalled();
    expect(presentation.focus).not.toHaveBeenCalled();
    expect(harness.openWindow).toHaveBeenCalledWith(`${origin}/tasks/task-1`);
  });

  test("a missing/disappeared tab or failed client lookup falls back to a new window", async () => {
    const harness = worker();
    const client = windowClient();
    client.navigate.mockRejectedValue(new Error("Window closed"));
    harness.matchAll.mockResolvedValue([
      client,
      { ...windowClient(), url: "bad URL" },
    ]);
    await harness.click({ href: "/tasks/task-1", recipientId });
    harness.matchAll.mockRejectedValueOnce(new Error("Clients unavailable"));
    await harness.click(null);
    expect(harness.openWindow.mock.calls).toEqual([
      [`${origin}/tasks/task-1`],
      [`${origin}/`],
    ]);
  });
});

describe("signed notification actions", () => {
  test.each(["STILL_ON_IT", "DONE"])(
    "posts %s without cookies, redirects or URL tokens",
    async (action) => {
      const harness = worker();
      await harness.click(
        { href: "/tasks/task-1", recipientId, actions: [{ action, token }] },
        action,
      );
      const [url, options] = harness.actionRequest.mock.calls[0];
      expect(url).toBe(`${origin}/api/push/action`);
      expect(options).toMatchObject({
        method: "POST",
        mode: "same-origin",
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      expect(options.signal).toBeInstanceOf(AbortSignal);
      expect(harness.setTimeout).toHaveBeenCalledWith(
        expect.any(Function),
        5_000,
      );
      expect(harness.clearTimeout).toHaveBeenCalledTimes(2);
      expect(harness.openWindow).not.toHaveBeenCalled();
    },
  );

  test("Blocked always opens the authenticated reason form without posting a token", async () => {
    const harness = worker(3);
    const options = await harness.push({
      ...basePayload,
      actions: staleActions,
    });
    await harness.click(options.data, "BLOCK");
    expect(harness.actionRequest).not.toHaveBeenCalled();
    expect(harness.openWindow).toHaveBeenCalledWith(
      `${origin}/tasks/task-1?intent=block`,
    );
    expect(JSON.stringify(harness.openWindow.mock.calls)).not.toContain(
      "token",
    );
  });

  test.each(["missing", "overlong", "unknown", "non-task"])(
    "invalid %s action safely opens its normal destination",
    async (kind) => {
      const harness = worker();
      const href = kind === "non-task" ? "/inbox" : "/tasks/task-1";
      const action = kind === "unknown" ? "UNKNOWN" : "DONE";
      const supplied =
        kind === "missing"
          ? undefined
          : kind === "overlong"
            ? "x".repeat(2_049)
            : token;
      await harness.click(
        { href, recipientId, actions: [{ action, token: supplied }] },
        action,
      );
      expect(harness.actionRequest).not.toHaveBeenCalled();
      expect(harness.openWindow).toHaveBeenCalledWith(`${origin}${href}`);
    },
  );

  test.each(["status", "body", "network", "json"])(
    "a failed %s response opens the task normally",
    async (failure) => {
      const harness = worker();
      if (failure === "network")
        harness.actionRequest.mockRejectedValueOnce(new Error("Offline"));
      else
        harness.actionRequest.mockResolvedValueOnce({
          ok: failure !== "status",
          json:
            failure === "json"
              ? async () => {
                  throw new Error("Not JSON");
                }
              : async () => ({ ok: false }),
        });
      await harness.click(
        {
          href: "/tasks/task-1",
          recipientId,
          actions: [{ action: "DONE", token }],
        },
        "DONE",
      );
      expect(harness.openWindow).toHaveBeenCalledWith(`${origin}/tasks/task-1`);
      expect(harness.clearTimeout).toHaveBeenCalledTimes(2);
    },
  );

  test("a bounded request abort opens the authenticated task", async () => {
    const harness = worker();
    harness.actionRequest.mockImplementationOnce(async (_url, options) => {
      await new Promise<void>((_resolve, reject) =>
        options.signal!.addEventListener("abort", () =>
          reject(new Error("Aborted")),
        ),
      );
      throw new Error("Unreachable after abort");
    });
    const pending = harness.click(
      {
        href: "/tasks/task-1",
        recipientId,
        actions: [{ action: "DONE", token }],
      },
      "DONE",
    );
    await vi.waitFor(() =>
      expect(harness.actionRequest).toHaveBeenCalledOnce(),
    );
    harness.timers[1]();
    await pending;
    expect(harness.openWindow).toHaveBeenCalledWith(`${origin}/tasks/task-1`);
  });
});
