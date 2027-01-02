import "fake-indexeddb/auto";
import { expect, test, vi } from "vitest";
import { type Android, connectionOf, LocalConnection } from "./local";
import type { Item } from "./model";
import { Storage } from "./storage";
import { Sync } from "./sync";

const NOTHING = { products: [], recipes: [], meals: [], weekly: [], stock: [], shops: [], settings: [], barcodes: [] };
const MILK = { id: "a", name: "Melk", quantity: "", added_at: 1, removed: false, rev: 1 } as unknown as Item;

test("keeps working without reception, and gets what a reminder changes", async () => {
  const listeners = new Map<string, () => void>();
  const add = (name: string, listener: () => void) => void listeners.set(name, listener);
  vi.stubGlobal("window", { addEventListener: add });
  vi.stubGlobal("document", { addEventListener: () => {}, visibilityState: "visible" });
  const asked: string[] = [];
  const android = {
    ask: (id: number, message: string) => {
      const { type } = JSON.parse(message) as { type: string };
      asked.push(type);
      const answer = type.endsWith("subscribe")
        ? { result: { ...NOTHING, items: [] } }
        : type.endsWith("apply")
          ? { result: { ...NOTHING, items: [MILK], rejected: [] } }
          : { error: "name_taken" };
      queueMicrotask(() => window.kookhulpAnswer(id, answer));
    },
  } as unknown as Android;
  const sync = new Sync(new Storage("local"), async () => connectionOf(new LocalConnection(android)), {
    ownsConnection: false,
    local: true,
  });
  await sync.start();
  expect(sync.getState().status).toBe("online");
  expect(listeners.has("offline")).toBe(false);

  sync.change({ type: "add", id: "a", name: "Melk", quantity: "" });
  await vi.waitFor(() => expect(sync.getState().pending).toBe(0));
  expect(sync.getState().items.map(({ name }) => name)).toEqual(["Melk"]);

  await expect(
    sync.request({ type: "kookhulp/shop/save", key: "s", base_rev: 0, shop: { name: "Slager" } }),
  ).rejects.toMatchObject({ code: "name_taken" });

  window.kookhulpChanged({ ...NOTHING, items: [{ ...MILK, name: "Karnemelk", rev: 2 }] });
  expect(sync.getState().items.map(({ name }) => name)).toEqual(["Karnemelk"]);
  expect(asked).toEqual(["kookhulp/shopping/subscribe", "kookhulp/shopping/apply", "kookhulp/shop/save"]);
});
