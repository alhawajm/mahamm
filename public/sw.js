/* Visible push and actor-bound offline capture. No authenticated response caching. */

try {
  if (typeof importScripts === "function") importScripts("/capture-queue.js");
} catch {
  // An optional queue upgrade must not break installed-device push handlers.
}

const actionOrder = ["STILL_ON_IT", "DONE", "BLOCK"];
const pushRequestTimeout = 5_000;

function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function safeTarget(value) {
  if (typeof value !== "string" || value.length > 2_048) return null;
  try {
    const url = new URL(value, self.location.origin);
    if (
      url.origin !== self.location.origin ||
      url.username ||
      url.password ||
      /[\\\u0000-\u0020]/u.test(value)
    )
      return null;
    const keys = [...url.searchParams.keys()];
    if (new Set(keys).size !== keys.length) return null;
    if (/^\/tasks\/[^/]+$/u.test(url.pathname)) {
      const id = decodeURIComponent(url.pathname.slice("/tasks/".length));
      if (!id || /[/\\?#\u0000-\u0020]/u.test(id) || id === "." || id === "..")
        return null;
      if (
        url.hash ||
        keys.some((key) => key !== "intent") ||
        (url.search && url.search !== "?intent=block")
      )
        return null;
    } else if (url.pathname === "/inbox") {
      if (
        url.hash ||
        keys.some((key) => !["tab", "task"].includes(key)) ||
        (url.searchParams.has("tab") &&
          !["received", "sent"].includes(url.searchParams.get("tab"))) ||
        (url.searchParams.has("task") && !url.searchParams.get("task")?.trim())
      )
        return null;
    } else if (url.pathname === "/") {
      if (
        keys.some((key) => key !== "digest") ||
        (url.search && url.search !== "?digest=open") ||
        (url.hash && url.hash !== "#daily-digest")
      )
        return null;
    } else if (
      /^\/settings(?:\/(?:admin(?:\/(?:users|departments))?|invitations))?$/u.test(
        url.pathname,
      )
    ) {
      if (
        url.search ||
        (url.hash && !/^#[A-Za-z][A-Za-z0-9_-]{0,79}$/u.test(url.hash))
      )
        return null;
    } else return null;
    return url;
  } catch {
    return null;
  }
}

function taskTarget(url) {
  return /^\/tasks\/[^/]+$/u.test(url.pathname);
}

async function belongsToCurrentAccount(recipientId) {
  if (
    typeof recipientId !== "string" ||
    !/^[A-Za-z0-9_-]{1,150}$/u.test(recipientId)
  )
    return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), pushRequestTimeout);
  try {
    const response = await fetch(
      new URL("/api/push/subscription", self.location.origin).href,
      {
        method: "GET",
        mode: "same-origin",
        credentials: "same-origin",
        redirect: "error",
        cache: "no-store",
        headers: { "x-mahamm-notification-actor": recipientId },
        signal: controller.signal,
      },
    );
    // An expired session can still use the signed device action.
    return response.status === 200 || response.status === 401;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function notificationActions(value, target) {
  if (!Array.isArray(value) || !taskTarget(target)) return [];
  const maximum =
    typeof Notification !== "undefined" &&
    Number.isFinite(Notification.maxActions)
      ? Math.min(3, Math.max(0, Math.floor(Notification.maxActions)))
      : 0;
  const actions = new Map();
  for (const item of value.slice(0, 20)) {
    if (
      !record(item) ||
      !actionOrder.includes(item.action) ||
      actions.has(item.action) ||
      typeof item.title !== "string" ||
      !item.title.trim() ||
      (item.action !== "BLOCK" &&
        (typeof item.token !== "string" ||
          !item.token ||
          item.token.length > 2_048))
    )
      continue;
    actions.set(item.action, {
      action: item.action,
      title: item.title.slice(0, 80),
      ...(item.action !== "BLOCK" ? { token: item.token } : {}),
    });
  }
  return actionOrder
    .flatMap((action) => actions.get(action) ?? [])
    .slice(0, maximum);
}

async function showPush(event) {
  let value;
  try {
    value = event.data?.json();
  } catch {
    // A malformed delivery still produces a visible, content-free notification.
  }
  const target = record(value) ? safeTarget(value.href) : null;
  const valid =
    target &&
    typeof value.title === "string" &&
    value.title.trim() &&
    typeof value.body === "string" &&
    ["en", "ar"].includes(value.lang) &&
    (await belongsToCurrentAccount(value.recipientId));
  const href = valid ? target.href : new URL("/", self.location.origin).href;
  const actions = valid ? notificationActions(value.actions, target) : [];
  const options = {
    body: valid ? value.body.slice(0, 1_000) : "",
    icon: "/icons/icon-192.png",
    lang: valid ? value.lang : "en",
    dir: valid && value.lang === "ar" ? "rtl" : "ltr",
    data: {
      href,
      ...(valid ? { recipientId: value.recipientId } : {}),
      actions: actions.map(({ action, token }) => ({
        action,
        ...(token ? { token } : {}),
      })),
    },
    ...(valid && typeof value.tag === "string" && value.tag
      ? { tag: value.tag.slice(0, 200) }
      : {}),
    ...(actions.length
      ? { actions: actions.map(({ action, title }) => ({ action, title })) }
      : {}),
  };
  const title = valid ? value.title.slice(0, 200) : "Mahamm · مهام";
  try {
    await self.registration.showNotification(title, options);
  } catch (error) {
    if (!actions.length) throw error;
    // Some platforms reject actions despite exposing a maximum. Body click works.
    await self.registration.showNotification(title, {
      ...options,
      actions: [],
      data: { ...options.data, actions: [] },
    });
  }
}

async function openTarget(target) {
  let windows = [];
  try {
    windows = await self.clients.matchAll({
      type: "window",
      includeUncontrolled: true,
    });
  } catch {
    // Opening the authenticated route remains available if client lookup fails.
  }
  const candidates = windows.filter((client) => {
    try {
      const url = new URL(client.url);
      return (
        url.origin === self.location.origin &&
        !url.pathname.startsWith("/api/") &&
        url.pathname.replace(/\/+$/u, "") !== "/review/present"
      );
    } catch {
      return false;
    }
  });
  candidates.sort(
    (left, right) =>
      Number(right.url === target.href) - Number(left.url === target.href) ||
      Number(Boolean(right.focused)) - Number(Boolean(left.focused)),
  );
  for (const client of candidates)
    try {
      const destination =
        client.url === target.href
          ? client
          : await client.navigate(target.href);
      if (
        !destination ||
        new URL(destination.url).origin !== self.location.origin
      )
        continue;
      await destination.focus();
      return;
    } catch {
      // A tab can disappear while an operating-system notification is being used.
    }
  await self.clients.openWindow(target.href);
}

async function applyAction(token) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), pushRequestTimeout);
  try {
    const response = await fetch(
      new URL("/api/push/action", self.location.origin).href,
      {
        method: "POST",
        mode: "same-origin",
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
        signal: controller.signal,
      },
    );
    return response.ok && (await response.json())?.ok === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function notificationClick(event) {
  event.notification.close();
  const data = record(event.notification.data) ? event.notification.data : {};
  const target = safeTarget(data.href);
  if (!target || !(await belongsToCurrentAccount(data.recipientId))) {
    await openTarget(new URL("/", self.location.origin));
    return;
  }
  const action = Array.isArray(data.actions)
    ? data.actions.find((item) => record(item) && item.action === event.action)
    : undefined;
  if (taskTarget(target) && actionOrder.includes(event.action) && action) {
    if (event.action === "BLOCK") target.search = "?intent=block";
    else if (
      typeof action.token === "string" &&
      action.token.length > 0 &&
      action.token.length <= 2_048 &&
      (await applyAction(action.token))
    )
      return;
  }
  await openTarget(target);
}

self.addEventListener("push", (event) => event.waitUntil(showPush(event)));
self.addEventListener("notificationclick", (event) =>
  event.waitUntil(notificationClick(event)),
);

self.addEventListener("sync", (event) => {
  const queue = self.MahammCaptureQueue;
  if (!queue || event.tag !== queue.syncTag) return;
  event.waitUntil(
    queue.replay().then((result) => {
      // Reject transient failures so supporting browsers retry later. Authentication
      // waits for an ordinary sign-in/foreground replay instead of sending blindly.
      if (result.paused === "transient" || result.paused === "offline")
        throw new Error("CAPTURE_REPLAY_DEFERRED");
    }),
  );
});
