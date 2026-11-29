/* Shared classic runtime: bundled by the app and imported by the service worker. */
((scope) => {
  "use strict";

  const databaseName = "mahamm-offline-capture";
  const storeName = "captures";
  const syncTag = "mahamm-capture-replay";
  const messageType = "mahamm-capture-queue-changed";
  const listeners = new Set();
  const identifier = /^[A-Za-z0-9_-]{1,150}$/u;
  const uuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
  let database;

  function record(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function failure() {
    return new Error("OFFLINE_STORAGE_UNAVAILABLE");
  }

  function detached(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function validActor(value) {
    return typeof value === "string" && identifier.test(value);
  }

  function validInstant(value) {
    return (
      typeof value === "string" &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u.test(value) &&
      Number.isFinite(Date.parse(value))
    );
  }

  function publicItem(item) {
    const { id, actorId, capturedAt, input, state, reason, source } = item;
    return detached({
      id,
      actorId,
      capturedAt,
      input,
      state,
      ...(reason ? { reason } : {}),
      ...(source ? { source } : {}),
    });
  }

  function open() {
    if (!scope.indexedDB) return Promise.reject(failure());
    if (database) return database;
    database = new Promise((resolve, reject) => {
      const request = scope.indexedDB.open(databaseName, 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore(storeName, {
          keyPath: ["actorId", "id"],
        });
        store.createIndex("actorId", "actorId", { unique: false });
      };
      request.onsuccess = () => {
        const connection = request.result;
        connection.onversionchange = () => {
          connection.close();
          database = undefined;
        };
        resolve(connection);
      };
      request.onerror = request.onblocked = () => {
        database = undefined;
        reject(failure());
      };
    });
    return database;
  }

  async function transaction(mode, run) {
    const connection = await open();
    return new Promise((resolve, reject) => {
      let tx;
      let value;
      try {
        // Wait for transaction completion, not the request's earlier success.
        tx = connection.transaction(storeName, mode, { durability: "strict" });
        tx.oncomplete = () => resolve(value);
        tx.onerror = tx.onabort = () => reject(failure());
        run(tx.objectStore(storeName), (result) => {
          value = result;
        });
      } catch {
        tx?.abort();
        reject(failure());
      }
    });
  }

  async function announce(actorId) {
    for (const listener of listeners)
      try {
        listener(actorId);
      } catch {
        // A view that unmounts cannot prevent durable queue processing.
      }
    try {
      if (scope.clients?.matchAll) {
        const clients = await scope.clients.matchAll({
          type: "window",
          includeUncontrolled: true,
        });
        for (const client of clients)
          client.postMessage({ type: messageType, actorId });
      } else if (typeof scope.BroadcastChannel === "function") {
        const channel = new scope.BroadcastChannel(messageType);
        channel.postMessage({ actorId });
        channel.close();
      }
    } catch {
      // Notification failure cannot undo a completed durable write.
    }
  }

  async function list(actorId) {
    if (!validActor(actorId)) throw failure();
    const items = await transaction("readonly", (store, result) => {
      const request = store.index("actorId").getAll(actorId);
      request.onsuccess = () => result(request.result);
    });
    return items
      .filter((item) => item.actorId === actorId)
      .sort(
        (left, right) =>
          left.capturedAt.localeCompare(right.capturedAt) ||
          left.id.localeCompare(right.id),
      )
      .map(publicItem);
  }

  async function save(value) {
    const id = value.id ?? scope.crypto.randomUUID();
    if (
      !validActor(value.actorId) ||
      typeof id !== "string" ||
      !uuid.test(id) ||
      !validInstant(value.capturedAt) ||
      !record(value.input) ||
      typeof value.input.title !== "string" ||
      !value.input.title.trim() ||
      (value.replaceReviewId !== undefined &&
        (typeof value.replaceReviewId !== "string" ||
          !uuid.test(value.replaceReviewId) ||
          value.replaceReviewId === id))
    )
      throw failure();
    const item = detached({
      id,
      actorId: value.actorId,
      capturedAt: value.capturedAt,
      input: value.input,
      state: "queued",
      ...(value.source ? { source: value.source } : {}),
    });
    const saved = await transaction("readwrite", (store, result) => {
      const insert = () => {
        const request = store.get([item.actorId, id]);
        request.onsuccess = () => {
          if (request.result) {
            if (
              request.result.capturedAt !== item.capturedAt ||
              JSON.stringify(request.result.input) !==
                JSON.stringify(item.input)
            ) {
              store.transaction.abort();
              return;
            }
            result(request.result);
          } else {
            store.add(item);
            result(item);
          }
          if (value.replaceReviewId)
            store.delete([item.actorId, value.replaceReviewId]);
        };
      };
      if (value.replaceReviewId) {
        const previous = store.get([item.actorId, value.replaceReviewId]);
        previous.onsuccess = () => {
          if (!previous.result || previous.result.state !== "review")
            store.transaction.abort();
          else insert();
        };
      } else insert();
    });
    await announce(item.actorId);
    return publicItem(saved);
  }

  async function remove(actorId, id) {
    if (!validActor(actorId) || typeof id !== "string" || !uuid.test(id))
      throw failure();
    const removed = await transaction("readwrite", (store, result) => {
      const request = store.get([actorId, id]);
      request.onsuccess = () => {
        if (!request.result || request.result.claimUntil > Date.now()) {
          result(false);
          return;
        }
        store.delete([actorId, id]);
        result(true);
      };
    });
    if (removed) await announce(actorId);
    return removed;
  }

  async function claim(actorId, id, token) {
    return transaction("readwrite", (store, result) => {
      const request = store.get([actorId, id]);
      request.onsuccess = () => {
        const item = request.result;
        if (!item || item.state !== "queued" || item.claimUntil > Date.now()) {
          result(null);
          return;
        }
        item.claimToken = token;
        item.claimUntil = Date.now() + 30_000;
        store.put(item);
        result(publicItem(item));
      };
    });
  }

  async function settle(actorId, id, token, outcome) {
    await transaction("readwrite", (store) => {
      const request = store.get([actorId, id]);
      request.onsuccess = () => {
        const item = request.result;
        // A concurrent removal or a new lease must never be overwritten.
        if (!item || item.claimToken !== token) return;
        if (outcome === "sent") store.delete([actorId, id]);
        else {
          delete item.claimToken;
          delete item.claimUntil;
          if (outcome !== "retry") {
            item.state = "review";
            item.reason = outcome;
          }
          store.put(item);
        }
      };
    });
  }

  async function request(path, init = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await scope.fetch(
        new URL(path, scope.location.origin).href,
        {
          ...init,
          mode: "same-origin",
          credentials: "same-origin",
          redirect: "error",
          cache: "no-store",
          signal: controller.signal,
        },
      );
      const value = response.ok ? await response.json() : undefined;
      return {
        ok: response.ok,
        status: response.status,
        value,
        replayVersion: response.headers.get("x-mahamm-capture-replay"),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async function replay(expectedActorId) {
    const result = { sent: [], review: [], remaining: 0 };
    if (expectedActorId !== undefined) {
      if (!validActor(expectedActorId)) return { ...result, paused: "auth" };
      result.remaining = (await list(expectedActorId)).length;
    }
    if (scope.navigator?.onLine === false)
      return { ...result, paused: "offline" };
    let actorId;
    try {
      const response = await request("/api/capture/context");
      if (response.status === 401 || response.status === 403)
        return { ...result, paused: "auth" };
      if (!response.ok) return { ...result, paused: "transient" };
      // An older server can accept a task without recording a receipt.
      if (response.replayVersion !== "1")
        return { ...result, paused: "transient" };
      const context = response.value;
      actorId = context?.currentUserId;
      if (
        !validActor(actorId) ||
        (expectedActorId && actorId !== expectedActorId)
      )
        return { ...result, paused: "auth" };
    } catch {
      return { ...result, paused: "transient" };
    }
    const queued = await list(actorId);
    for (const item of queued) {
      if (item.state !== "queued") continue;
      const token = scope.crypto.randomUUID();
      const capture = await claim(actorId, item.id, token);
      if (!capture) continue;
      let outcome = "retry";
      try {
        const response = await request("/api/tasks", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-mahamm-capture-actor": actorId,
            "x-mahamm-capture-id": capture.id,
            "x-mahamm-captured-at": capture.capturedAt,
          },
          body: JSON.stringify(capture.input),
        });
        if (response.ok) {
          const task = response.value;
          if (!record(task) || typeof task.id !== "string") throw failure();
          outcome = "sent";
          result.sent.push({ id: capture.id, task });
        } else if (response.status === 404) {
          outcome = "sent";
          result.sent.push({ id: capture.id, unavailable: true });
        } else if (response.status === 401 || response.status === 403) {
          result.paused = "auth";
        } else if (response.status === 400 || response.status === 409) {
          outcome = response.status === 409 ? "CONFLICT" : "INVALID_INPUT";
          result.review.push({ id: capture.id, reason: outcome });
        } else result.paused = "transient";
      } catch {
        result.paused = "transient";
      } finally {
        await settle(actorId, item.id, token, outcome);
      }
      if (result.paused) break;
    }
    const remaining = await list(actorId);
    result.remaining = remaining.length;
    if (!result.paused && remaining.some((item) => item.state === "queued"))
      result.paused = "transient";
    if (result.sent.length || result.review.length) await announce(actorId);
    return result;
  }

  scope.MahammCaptureQueue = Object.freeze({
    save,
    list,
    remove,
    replay,
    syncTag,
    messageType,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
})(globalThis);
