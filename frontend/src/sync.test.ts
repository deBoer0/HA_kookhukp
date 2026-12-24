import "fake-indexeddb/auto";
import { type Connection, ERR_INVALID_AUTH } from "home-assistant-js-websocket";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Item, Op } from "./model";
import { Storage } from "./storage";
import { Sync } from "./sync";

/** A server that applies "add" and "check", behind a connection we can break. */
class FakeServer {
  items = new Map<string, Item>();
  received: string[] = [];
  rev = 0;
  mode: "ok" | "silent" | "loses-answer" | "not-loaded" = "ok";
  connected = true;
  reconnects = 0;
  private listeners = new Map<string, (() => void)[]>();
  private onEvent?: (event: unknown) => void;

  fire(event: string) {
    this.connected = event === "ready";
    this.listeners.get(event)?.forEach((listener) => listener());
  }

  put(id: string, values: Partial<Item>) {
    const item: Item = {
      id,
      name: id,
      quantity: "",
      added_by: "u1",
      added_at: this.rev,
      checked: false,
      checked_by: null,
      removed: false,
      ...this.items.get(id),
      ...values,
      rev: ++this.rev,
    };
    this.items.set(id, item);
    return item;
  }

  /** The other phone changes something. */
  push(id: string, values: Partial<Item>) {
    this.onEvent?.({ type: "changes", items: [this.put(id, values)] });
  }

  connection = {
    addEventListener: (event: string, listener: () => void) => {
      this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
    },
    reconnect: () => {
      this.reconnects++;
    },
    ping: () => (this.mode === "silent" ? new Promise(() => {}) : Promise.resolve()),
    subscribeMessage: async (callback: (event: unknown) => void) => {
      if (this.mode === "not-loaded") {
        throw { code: "unknown_command" };
      }
      this.onEvent = callback;
      callback({ type: "list", items: [...this.items.values()], users: { u1: "Rene" } });
      return async () => {};
    },
    sendMessagePromise: async ({ ops }: { ops: Op[] }) => {
      if (this.mode === "silent") {
        return new Promise(() => {});
      }
      const changed: Item[] = [];
      for (const op of ops) {
        if (!this.received.includes(op.op_id)) {
          this.received.push(op.op_id);
          if (op.type === "add") this.put(op.id, { name: op.name });
          if (op.type === "check") this.put(op.id, { checked: op.checked });
        }
        if ("id" in op) changed.push(this.items.get(op.id)!);
      }
      if (this.mode === "loses-answer") {
        return new Promise(() => {});
      }
      return { items: changed, rejected: [] };
    },
  } as unknown as Connection;

  constructor() {
    Object.defineProperty(this.connection, "connected", { get: () => this.connected });
  }
}

let database = 0;
let storage: Storage;
let server: FakeServer;

beforeEach(() => {
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  storage = new Storage(`test-${database++}`);
  server = new FakeServer();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const start = (connect = async () => server.connection) => {
  const sync = new Sync(storage, connect, {
    ownsConnection: true,
    timeout: 30,
    retryDelay: 30,
    pingInterval: 1e6,
  });
  void sync.start();
  return sync;
};
const names = (sync: Sync) => sync.getState().items.map((item) => item.name);
const until = (check: () => void) => vi.waitFor(check, { timeout: 2000, interval: 5 });

test("opens without a connection, with the list and unsent changes of last time", async () => {
  server.put("a", { name: "Melk" });
  const before = start();
  await until(() => expect(before.getState().status).toBe("online"));
  server.fire("disconnected");
  before.change({ type: "add", id: "b", name: "Brood", quantity: "" });
  before.change({ type: "check", id: "a", checked: true });
  await until(async () => expect(await storage.loadOutbox()).toHaveLength(2));

  const after = start(async () => {
    throw new Error("no network");
  });
  await until(() => expect(after.getState().status).toBe("offline"));
  expect(names(after)).toEqual(["Melk", "Brood"]);
  expect(after.getState().items[0]?.checked).toBe(true);
  expect(after.getState()).toMatchObject({ pending: 2, users: { u1: "Rene" } });
  expect(server.items.has("b")).toBe(false);
});

test("sends saved changes once there is a connection, and then forgets them", async () => {
  await storage.addToOutbox({ op_id: "1", type: "add", id: "a", name: "Melk", quantity: "" });
  await storage.addToOutbox({ op_id: "2", type: "check", id: "a", checked: true });
  const sync = start();
  await until(() => expect(server.received).toEqual(["1", "2"]));
  await until(() => expect(sync.getState().pending).toBe(0));
  expect(server.items.get("a")?.checked).toBe(true);
  await until(async () => expect(await storage.loadOutbox()).toEqual([]));
});

test("shows changes of the other phone, but keeps an unsent change visible", async () => {
  server.put("a", { name: "Melk" });
  const sync = start();
  await until(() => expect(sync.getState().status).toBe("online"));
  server.push("b", { name: "Brood" });
  expect(names(sync)).toEqual(["Melk", "Brood"]);

  server.mode = "silent";
  sync.change({ type: "check", id: "a", checked: true });
  server.push("a", { name: "Halfvolle melk" });
  expect(sync.getState().items[0]).toMatchObject({ name: "Halfvolle melk", checked: true });
});

test("keeps a change when the answer gets lost, and resends the same change", async () => {
  server.put("a", {});
  const sync = start();
  await until(() => expect(sync.getState().status).toBe("online"));
  server.mode = "loses-answer";
  sync.change({ type: "check", id: "a", checked: true });
  await until(() => expect(sync.getState().status).toBe("offline"));
  expect(server.reconnects).toBe(1);
  expect(sync.getState().pending).toBe(1);

  server.mode = "ok";
  server.fire("disconnected");
  server.fire("ready");
  await until(() => expect(sync.getState().pending).toBe(0));
  expect(server.received).toHaveLength(1);
});

test("keeps trying while Home Assistant is still starting", async () => {
  server.mode = "not-loaded";
  const sync = start();
  await until(() => expect(sync.getState().status).toBe("offline"));
  server.mode = "ok";
  await until(() => expect(sync.getState().status).toBe("online"));
});

test("asks to log in, without losing changes", async () => {
  const sync = start(async () => {
    throw ERR_INVALID_AUTH;
  });
  await until(() => expect(sync.getState().status).toBe("login"));
  sync.change({ type: "add", id: "a", name: "Melk", quantity: "" });
  expect(names(sync)).toEqual(["Melk"]);
  await until(async () => expect(await storage.loadOutbox()).toHaveLength(1));
});
