import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, test, vi } from "vitest";

import {
  initializeOfflineCaptureQueue,
  replayOfflineCaptures,
  saveOfflineCapture,
  subscribeOfflineCaptures,
} from "../../src/features/capture/offline-queue";
import type {
  OfflineCapture,
  OfflineCaptureReplayResult,
  OfflineCaptureSave,
} from "../../src/features/capture/offline-queue";
import { captureReplayVersionHeader } from "../../src/lib/capture-replay";

const source = readFileSync(
  new URL("../../public/capture-queue.js", import.meta.url),
  "utf8",
);
const workerSource = readFileSync(
  new URL("../../public/sw.js", import.meta.url),
  "utf8",
);
const origin = "https://mahamm.example.invalid";
const actorId = "actor-one";
const secondActor = "actor-two";
const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const nextId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const capturedAt = "2026-10-28T07:00:00.000Z";
afterEach(() => vi.unstubAllGlobals());
const input = {
  title: "Preserved offline task",
  description: "Prepared details",
  ownerId: actorId,
  requesterId: actorId,
  projectId: null,
  dueDate: "2026-10-29",
  dueTime: "13:00",
  priority: "HIGH" as const,
  isPrivate: true,
  assignDirectly: false,
  checklist: ["First item", "Second item"],
};
type Stored = OfflineCapture & { claimToken?: string; claimUntil?: number };
type Key = [string, string];
type Request<T> = { result?: T; onsuccess?: () => void };

/** Small transaction model: serialized isolation, detached reads and atomic abort. */
class FixtureDatabase {
  rows = new Map<string, Stored>();
  transactions: FixtureTransaction[] = [];
  abortNextCommit = false;
  private tail = Promise.resolve();

  transaction(_store: string, mode: string) {
    const transaction = new FixtureTransaction(this, mode);
    this.transactions.push(transaction);
    const done = new Promise<void>((resolve) => {
      transaction.finish = resolve;
    });
    this.tail.then(() => transaction.start());
    this.tail = done;
    return transaction;
  }
}

class FixtureTransaction {
  oncomplete?: () => void;
  onabort?: () => void;
  onerror?: () => void;
  finish = () => {};
  private snapshot = new Map<string, Stored>();
  private requests: (() => void)[] = [];
  private aborted = false;

  constructor(
    private database: FixtureDatabase,
    private mode: string,
  ) {}

  start() {
    this.snapshot = new Map(
      [...this.database.rows].map(([key, value]) => [
        key,
        structuredClone(value),
      ]),
    );
    this.next();
  }

  abort() {
    this.aborted = true;
  }

  private next() {
    queueMicrotask(() => {
      if (this.aborted) {
        this.onabort?.();
        this.finish();
        return;
      }
      const request = this.requests.shift();
      if (request) {
        request();
        this.next();
        return;
      }
      if (this.mode === "readwrite" && this.database.abortNextCommit) {
        this.database.abortNextCommit = false;
        this.abort();
        this.next();
        return;
      }
      if (this.mode === "readwrite") this.database.rows = this.snapshot;
      this.oncomplete?.();
      this.finish();
    });
  }

  private request<T>(run: () => T): Request<T> {
    const request: Request<T> = {};
    this.requests.push(() => {
      request.result = structuredClone(run());
      request.onsuccess?.();
    });
    return request;
  }

  objectStore() {
    const key = (value: Key) => JSON.stringify(value);
    return {
      transaction: this,
      get: (value: Key) => this.request(() => this.snapshot.get(key(value))),
      put: (value: Stored) =>
        this.request(() =>
          this.snapshot.set(key([value.actorId, value.id]), value),
        ),
      add: (value: Stored) =>
        this.request(() => {
          if (this.snapshot.has(key([value.actorId, value.id]))) this.abort();
          else this.snapshot.set(key([value.actorId, value.id]), value);
          return undefined;
        }),
      delete: (value: Key) =>
        this.request(() => this.snapshot.delete(key(value))),
      index: () => ({
        getAll: (owner: string) =>
          this.request(() =>
            [...this.snapshot.values()].filter(
              (value) => value.actorId === owner,
            ),
          ),
      }),
    };
  }
}

interface Runtime {
  save(value: OfflineCaptureSave): Promise<OfflineCapture>;
  list(actorId: string): Promise<OfflineCapture[]>;
  remove(actorId: string, id: string): Promise<boolean>;
  replay(actorId?: string): Promise<OfflineCaptureReplayResult>;
  subscribe(callback: (actorId: string) => void): () => void;
  syncTag: string;
  messageType: string;
}

function harness(database = new FixtureDatabase()) {
  let activeActor = actorId;
  const post = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async () => Response.json({ id: "saved-task" }),
  );
  const lookup = vi.fn(async () =>
    Response.json(
      { currentUserId: activeActor },
      { headers: { [captureReplayVersionHeader]: "1" } },
    ),
  );
  const fetch = vi.fn((url: string, init: RequestInit) =>
    init.method === "POST" ? post(url, init) : lookup(),
  );
  const callbacks: { onsuccess?: () => void; result: FixtureDatabase }[] = [];
  const indexedDB = {
    open: vi.fn(() => {
      const request = { result: database };
      callbacks.push(request);
      queueMicrotask(() => callbacks.shift()?.onsuccess?.());
      return request;
    }),
  };
  const postMessage = vi.fn();
  const context = {
    indexedDB,
    location: { origin },
    navigator: { onLine: true },
    crypto: { randomUUID: () => crypto.randomUUID() },
    fetch,
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
    clients: { matchAll: vi.fn(async () => [{ postMessage }]) },
    MahammCaptureQueue: undefined as Runtime | undefined,
  };
  runInNewContext(source, context);
  return {
    queue: context.MahammCaptureQueue!,
    database,
    post,
    lookup,
    fetch,
    postMessage,
    context,
    setActor: (actor: string) => {
      activeActor = actor;
    },
    save: (extra: Partial<OfflineCaptureSave> = {}) =>
      context.MahammCaptureQueue!.save({
        actorId,
        id,
        capturedAt,
        input,
        ...extra,
      }),
  };
}

describe("durable actor-bound capture storage", () => {
  test("resolves only after commit and detaches input, source and reads", async () => {
    const fixture = harness();
    const details = {
      description: "Original",
      checklistText: "One",
      isPrivate: true,
    };
    const draft = { input: "Literal @Sara", choices: {}, literals: [] };
    const saved = await fixture.save({ source: { draft, details } });
    expect(fixture.database.rows.size).toBe(1);
    expect(saved).toMatchObject({
      id,
      actorId,
      capturedAt,
      input,
      state: "queued",
    });
    details.description = "Mutated";
    saved.input.title = "Changed outside storage";
    const [again] = await fixture.queue.list(actorId);
    expect(again.input.title).toBe(input.title);
    expect(again.source?.details.description).toBe("Original");
    expect(again).not.toHaveProperty("claimToken");
  });

  test("a request success followed by transaction abort never promises local save", async () => {
    const fixture = harness();
    fixture.database.abortNextCommit = true;
    await expect(fixture.save()).rejects.toThrow("OFFLINE_STORAGE_UNAVAILABLE");
    expect(await fixture.queue.list(actorId)).toEqual([]);
    expect(fixture.postMessage).not.toHaveBeenCalled();
  });

  test("survives a new runtime and keeps two accounts separate", async () => {
    const first = harness();
    await first.save();
    await first.save({ actorId: secondActor });
    const second = harness(first.database);
    expect(await second.queue.list(actorId)).toHaveLength(1);
    expect(await second.queue.list(secondActor)).toHaveLength(1);
    expect(await second.queue.remove(actorId, id)).toBe(true);
    expect(await second.queue.list(actorId)).toEqual([]);
    expect(await second.queue.list(secondActor)).toHaveLength(1);
  });

  test("stable IDs never overwrite immutable capture snapshots", async () => {
    const fixture = harness();
    await fixture.save();
    await fixture.save();
    await expect(
      fixture.save({ input: { ...input, title: "Different capture" } }),
    ).rejects.toThrow("OFFLINE_STORAGE_UNAVAILABLE");
    expect(await fixture.queue.list(actorId)).toHaveLength(1);
    expect((await fixture.queue.list(actorId))[0].input).toEqual(input);
  });

  test("only review items can be atomically replaced by a corrected capture", async () => {
    const fixture = harness();
    await fixture.save();
    await expect(
      fixture.save({ id: nextId, replaceReviewId: id }),
    ).rejects.toThrow("OFFLINE_STORAGE_UNAVAILABLE");
    fixture.post.mockResolvedValue(new Response(null, { status: 400 }));
    await fixture.queue.replay(actorId);
    fixture.database.abortNextCommit = true;
    await expect(
      fixture.save({ id: nextId, replaceReviewId: id }),
    ).rejects.toThrow("OFFLINE_STORAGE_UNAVAILABLE");
    expect((await fixture.queue.list(actorId))[0]).toMatchObject({
      id,
      state: "review",
    });
    await fixture.save({ id: nextId, replaceReviewId: id });
    expect(await fixture.queue.list(actorId)).toMatchObject([
      { id: nextId, state: "queued" },
    ]);
  });

  test("rejects invalid identity, UUID or timestamp before writing", async () => {
    const fixture = harness();
    for (const extra of [
      { actorId: "other\nactor" },
      { id: "not-a-uuid" },
      { capturedAt: "yesterday" },
      { capturedAt: "2026-99-99T07:00:00.000Z" },
    ])
      await expect(fixture.save(extra)).rejects.toThrow(
        "OFFLINE_STORAGE_UNAVAILABLE",
      );
    expect(fixture.database.rows.size).toBe(0);
  });

  test("missing IndexedDB reports unavailable storage without sending network requests", async () => {
    const context = {
      crypto,
      MahammCaptureQueue: undefined as Runtime | undefined,
    };
    runInNewContext(source, context);
    await expect(context.MahammCaptureQueue!.list(actorId)).rejects.toThrow(
      "OFFLINE_STORAGE_UNAVAILABLE",
    );
  });

  test("notifies views with identity only and tolerates disappearing clients", async () => {
    const fixture = harness();
    const listener = vi.fn();
    const unsubscribe = fixture.queue.subscribe(listener);
    await fixture.save();
    expect(listener).toHaveBeenCalledWith(actorId);
    expect(fixture.postMessage).toHaveBeenCalledWith({
      type: "mahamm-capture-queue-changed",
      actorId,
    });
    unsubscribe();
    fixture.context.clients.matchAll.mockRejectedValue(new Error("closed"));
    expect(await fixture.queue.remove(actorId, id)).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(await fixture.queue.remove(actorId, id)).toBe(false);
  });
});

describe("capture replay", () => {
  test("sends frozen input with original UUID and timestamp, then acknowledges once", async () => {
    const fixture = harness();
    await fixture.save();
    const result = await fixture.queue.replay(actorId);
    expect(result).toMatchObject({
      sent: [{ id, task: { id: "saved-task" } }],
      remaining: 0,
    });
    const [url, init] = fixture.post.mock.calls[0];
    expect(url).toBe(`${origin}/api/tasks`);
    expect(init).toMatchObject({
      mode: "same-origin",
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        "x-mahamm-capture-actor": actorId,
        "x-mahamm-capture-id": id,
        "x-mahamm-captured-at": capturedAt,
      },
    });
    expect(JSON.parse(init.body as string)).toEqual(input);
    expect(JSON.parse(init.body as string)).not.toHaveProperty("source");
    await fixture.queue.replay(actorId);
    expect(fixture.post).toHaveBeenCalledTimes(1);
  });

  test("worker discovers actual active account and never sends another account's data", async () => {
    const fixture = harness();
    await fixture.save();
    await fixture.save({ actorId: secondActor, id: nextId });
    fixture.setActor(secondActor);
    expect(await fixture.queue.replay(actorId)).toMatchObject({
      paused: "auth",
    });
    expect(fixture.post).not.toHaveBeenCalled();
    await fixture.queue.replay();
    expect(fixture.post).toHaveBeenCalledTimes(1);
    expect(fixture.post.mock.calls[0][1].headers).toMatchObject({
      "x-mahamm-capture-actor": secondActor,
      "x-mahamm-capture-id": nextId,
    });
    expect(await fixture.queue.list(actorId)).toHaveLength(1);
  });

  test.each([401, 403])(
    "unauthenticated context %s pauses intact",
    async (status) => {
      const fixture = harness();
      await fixture.save();
      fixture.lookup.mockResolvedValue(new Response(null, { status }));
      expect(await fixture.queue.replay(actorId)).toMatchObject({
        paused: "auth",
      });
      expect(fixture.post).not.toHaveBeenCalled();
      expect(await fixture.queue.list(actorId)).toHaveLength(1);
    },
  );

  test.each([401, 403])(
    "actor stale POST %s pauses all later sends",
    async (status) => {
      const fixture = harness();
      await fixture.save();
      await fixture.save({ id: nextId });
      fixture.post.mockResolvedValue(new Response(null, { status }));
      expect(await fixture.queue.replay(actorId)).toMatchObject({
        paused: "auth",
        remaining: 2,
      });
      expect(fixture.post).toHaveBeenCalledTimes(1);
      expect((await fixture.queue.list(actorId))[0].state).toBe("queued");
    },
  );

  test.each([400, 409])(
    "permanent %s needs review and keeps the source",
    async (status) => {
      const fixture = harness();
      await fixture.save();
      fixture.post.mockResolvedValue(new Response(null, { status }));
      const reason = status === 409 ? "CONFLICT" : "INVALID_INPUT";
      expect(await fixture.queue.replay(actorId)).toMatchObject({
        review: [{ id, reason }],
      });
      expect((await fixture.queue.list(actorId))[0]).toMatchObject({
        state: "review",
        reason,
        input,
      });
      await fixture.queue.replay(actorId);
      expect(fixture.post).toHaveBeenCalledTimes(1);
    },
  );

  test("404 acknowledges a formerly saved task without resurrecting it", async () => {
    const fixture = harness();
    await fixture.save();
    fixture.post.mockResolvedValue(new Response(null, { status: 404 }));
    expect(await fixture.queue.replay(actorId)).toMatchObject({
      sent: [{ id, unavailable: true }],
      remaining: 0,
    });
    expect(await fixture.queue.list(actorId)).toEqual([]);
  });

  test("invalid successful JSON cannot falsely acknowledge a capture", async () => {
    const fixture = harness();
    await fixture.save();
    fixture.post.mockResolvedValueOnce(
      new Response("not JSON", { status: 201 }),
    );
    expect(await fixture.queue.replay(actorId)).toMatchObject({
      paused: "transient",
      remaining: 1,
    });
    expect(await fixture.queue.list(actorId)).toHaveLength(1);
    await fixture.queue.replay(actorId);
    expect(await fixture.queue.list(actorId)).toEqual([]);
  });

  test("lost ACK preserves the same key for safe server-idempotent retry", async () => {
    const fixture = harness();
    await fixture.save();
    fixture.post.mockRejectedValueOnce(
      new Error("connection lost after commit"),
    );
    expect(await fixture.queue.replay(actorId)).toMatchObject({
      paused: "transient",
      remaining: 1,
    });
    expect((await fixture.queue.list(actorId))[0].state).toBe("queued");
    await fixture.queue.replay(actorId);
    expect(fixture.post).toHaveBeenCalledTimes(2);
    expect(fixture.post.mock.calls[0][1].headers).toEqual(
      fixture.post.mock.calls[1][1].headers,
    );
    expect(await fixture.queue.list(actorId)).toEqual([]);
  });

  test("transient completion cannot recreate an item removed by a concurrent client", async () => {
    const fixture = harness();
    await fixture.save();
    fixture.post.mockImplementationOnce(async () => {
      fixture.database.rows.clear();
      throw new Error("connection failed");
    });
    expect(await fixture.queue.replay(actorId)).toMatchObject({
      paused: "transient",
      remaining: 0,
    });
    expect(await fixture.queue.list(actorId)).toEqual([]);
  });

  test("a stale lease is recoverable after an interrupted worker", async () => {
    const fixture = harness();
    await fixture.save();
    const stored = [...fixture.database.rows.values()][0];
    stored.claimToken = "interrupted-runtime";
    stored.claimUntil = Date.now() - 1;
    await fixture.queue.replay(actorId);
    expect(fixture.post).toHaveBeenCalledOnce();
    expect(await fixture.queue.list(actorId)).toEqual([]);
  });

  test("simultaneous runtime replays claim one send and cannot remove a sending item", async () => {
    const fixture = harness();
    await fixture.save();
    let release!: (response: Response) => void;
    fixture.post.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const replay = fixture.queue.replay(actorId);
    await vi.waitFor(() => expect(fixture.post).toHaveBeenCalledOnce());
    const second = harness(fixture.database);
    await second.queue.replay(actorId);
    expect(second.post).not.toHaveBeenCalled();
    expect(await second.queue.remove(actorId, id)).toBe(false);
    release(Response.json({ id: "saved-task" }));
    await replay;
    expect(await fixture.queue.list(actorId)).toEqual([]);
  });

  test("offline replay avoids identity and task network requests", async () => {
    const fixture = harness();
    await fixture.save();
    fixture.context.navigator.onLine = false;
    expect(await fixture.queue.replay(actorId)).toMatchObject({
      paused: "offline",
    });
    expect(fixture.fetch).not.toHaveBeenCalled();
    expect(await fixture.queue.list(actorId)).toHaveLength(1);
  });

  test("retains the queue when the connected server has no idempotent replay support", async () => {
    const fixture = harness();
    await fixture.save();
    fixture.lookup.mockResolvedValueOnce(
      Response.json({ currentUserId: actorId }),
    );
    await expect(fixture.queue.replay(actorId)).resolves.toMatchObject({
      paused: "transient",
      remaining: 1,
    });
    expect(fixture.post).not.toHaveBeenCalled();
  });

  test.each([429, 500, 503])(
    "transient status %s retains queued data",
    async (status) => {
      const fixture = harness();
      await fixture.save();
      fixture.post.mockResolvedValue(new Response(null, { status }));
      expect(await fixture.queue.replay(actorId)).toMatchObject({
        paused: "transient",
        remaining: 1,
      });
      expect((await fixture.queue.list(actorId))[0]).toMatchObject({
        state: "queued",
      });
    },
  );
});

describe("typed foreground queue wrapper", () => {
  test("initialization is SSR safe and registers without notification permission", async () => {
    vi.stubGlobal("navigator", undefined);
    await initializeOfflineCaptureQueue();
    const register = vi.fn(async () => undefined);
    const requestPermission = vi.fn();
    vi.stubGlobal("navigator", { serviceWorker: { register } });
    vi.stubGlobal("Notification", { requestPermission });
    await initializeOfflineCaptureQueue();
    expect(register).toHaveBeenCalledWith("/sw.js", {
      scope: "/",
      updateViaCache: "none",
    });
    expect(requestPermission).not.toHaveBeenCalled();
  });

  test("validates prepared input before storage and opportunistically registers sync", async () => {
    const fixture = harness();
    const register = vi.fn(async () => undefined);
    vi.stubGlobal("MahammCaptureQueue", fixture.queue);
    vi.stubGlobal("navigator", {
      serviceWorker: { getRegistration: async () => ({ sync: { register } }) },
    });
    await expect(
      saveOfflineCapture({
        actorId,
        id,
        capturedAt,
        input: { ...input, title: "" },
      }),
    ).rejects.toThrow();
    expect(await fixture.queue.list(actorId)).toEqual([]);
    await saveOfflineCapture({ actorId, id, capturedAt, input });
    await vi.waitFor(() =>
      expect(register).toHaveBeenCalledWith("mahamm-capture-replay"),
    );
    expect(await fixture.queue.list(actorId)).toHaveLength(1);
  });

  test("a successful acknowledgment survives a newer DTO shape", async () => {
    const fixture = harness();
    vi.stubGlobal("MahammCaptureQueue", fixture.queue);
    await fixture.save();
    expect(await replayOfflineCaptures(actorId)).toMatchObject({
      sent: [{ id }],
      remaining: 0,
    });
    expect(await fixture.queue.list(actorId)).toEqual([]);
  });

  test("subscribes to local and worker identity-only events and cleans up", async () => {
    const fixture = harness();
    const addEventListener = vi.fn();
    const removeEventListener = vi.fn();
    vi.stubGlobal("MahammCaptureQueue", fixture.queue);
    vi.stubGlobal("navigator", {
      serviceWorker: { addEventListener, removeEventListener },
    });
    const listener = vi.fn();
    const unsubscribe = subscribeOfflineCaptures(listener);
    await fixture.save();
    expect(listener).toHaveBeenCalledWith(actorId);
    const message = addEventListener.mock.calls[0][1] as (
      event: MessageEvent,
    ) => void;
    message(
      new MessageEvent("message", {
        data: { type: "mahamm-capture-queue-changed", actorId: secondActor },
      }),
    );
    message(new MessageEvent("message", { data: { type: "other", actorId } }));
    expect(listener.mock.calls).toEqual([[actorId], [secondActor]]);
    unsubscribe();
    expect(removeEventListener).toHaveBeenCalledWith("message", message);
    await fixture.queue.remove(actorId, id);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  test("restricted BroadcastChannel still permits ordinary local queue updates", async () => {
    const fixture = harness();
    vi.stubGlobal("MahammCaptureQueue", fixture.queue);
    vi.stubGlobal("navigator", undefined);
    vi.stubGlobal("window", {});
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        constructor() {
          throw new Error("storage restricted");
        }
      },
    );
    const listener = vi.fn();
    const unsubscribe = subscribeOfflineCaptures(listener);
    await fixture.save();
    expect(listener).toHaveBeenCalledWith(actorId);
    unsubscribe();
  });
});

describe("service worker capture sync", () => {
  function worker(result: Partial<OfflineCaptureReplayResult> = {}) {
    const handlers = new Map<
      string,
      (event: Record<string, unknown>) => void
    >();
    const replay = vi.fn(async () => ({
      sent: [],
      review: [],
      remaining: 0,
      ...result,
    }));
    const importScripts = vi.fn();
    runInNewContext(workerSource, {
      self: {
        MahammCaptureQueue: { replay, syncTag: "mahamm-capture-replay" },
        addEventListener: (
          type: string,
          handler: (event: Record<string, unknown>) => void,
        ) => handlers.set(type, handler),
      },
      importScripts,
    });
    return { handlers, replay, importScripts };
  }

  test("imports only same-origin runtime and keeps unrelated sync tags untouched", () => {
    const fixture = worker();
    expect(fixture.importScripts).toHaveBeenCalledWith("/capture-queue.js");
    const waitUntil = vi.fn();
    fixture.handlers.get("sync")!({ tag: "other-job", waitUntil });
    expect(waitUntil).not.toHaveBeenCalled();
    expect(fixture.replay).not.toHaveBeenCalled();
    expect(fixture.handlers.has("fetch")).toBe(false);
  });

  test.each([undefined, "auth", "transient", "offline"] as const)(
    "sync %s outcome uses current session discovery and retries only connectivity failure",
    async (paused) => {
      const fixture = worker({ paused });
      let pending!: Promise<unknown>;
      fixture.handlers.get("sync")!({
        tag: "mahamm-capture-replay",
        waitUntil: (promise: Promise<unknown>) => {
          pending = promise;
        },
      });
      expect(fixture.replay).toHaveBeenCalledWith();
      if (paused === "transient" || paused === "offline")
        await expect(pending).rejects.toThrow("CAPTURE_REPLAY_DEFERRED");
      else await expect(pending).resolves.toBeUndefined();
    },
  );

  test("missing optional runtime cannot break installed push handlers", () => {
    const handlers: string[] = [];
    runInNewContext(workerSource, {
      self: { addEventListener: (type: string) => handlers.push(type) },
      importScripts: () => {
        throw new Error("runtime temporarily unavailable");
      },
    });
    expect(handlers).toContain("push");
    expect(handlers).toContain("notificationclick");
  });
});
