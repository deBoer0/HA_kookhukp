import type { AuthData } from "home-assistant-js-websocket";
import { type DBSchema, type IDBPDatabase, openDB } from "idb";
import type { CookbookRows, Item, Op } from "./model";

export interface Cached {
  items: Item[];
  users: Record<string, string>;
  lastSync: number;
}

interface Schema extends DBSchema {
  keyval: { key: string; value: unknown };
  outbox: { key: string; value: { op_id: string; seq: number; op: Op } };
}

/** What this phone remembers: the last known list and the unsent changes. */
export class Storage {
  private db: Promise<IDBPDatabase<Schema>>;
  private lastSeq = 0;

  constructor(name = "kookhulp") {
    this.db = openDB<Schema>(name, 1, {
      upgrade(db) {
        db.createObjectStore("keyval");
        db.createObjectStore("outbox", { keyPath: "op_id" });
      },
    });
    // Every method awaits this promise and reports the failure itself.
    this.db.catch(() => undefined);
  }

  async loadCached(): Promise<Cached | undefined> {
    return (await (await this.db).get("keyval", "shopping")) as Cached | undefined;
  }

  async saveCached(cached: Cached): Promise<void> {
    await (await this.db).put("keyval", cached, "shopping");
  }

  async loadCookbook(): Promise<CookbookRows | undefined> {
    return (await (await this.db).get("keyval", "cookbook")) as CookbookRows | undefined;
  }

  async saveCookbook(rows: CookbookRows): Promise<void> {
    await (await this.db).put("keyval", rows, "cookbook");
  }

  /** Forget everything, because it is about other data. */
  async clear(): Promise<void> {
    const tx = (await this.db).transaction(["keyval", "outbox"], "readwrite");
    await Promise.all([
      tx.objectStore("keyval").clear(),
      tx.objectStore("outbox").clear(),
      tx.done,
    ]);
  }

  /** What someone typed but did not save yet. */
  async loadDraft<T>(key: string): Promise<T | undefined> {
    return (await (await this.db).get("keyval", `draft:${key}`)) as T | undefined;
  }

  async saveDraft(key: string, draft: unknown): Promise<void> {
    const db = await this.db;
    await (draft === null
      ? db.delete("keyval", `draft:${key}`)
      : db.put("keyval", draft, `draft:${key}`));
  }

  async loadOutbox(): Promise<Op[]> {
    const rows = await (await this.db).getAll("outbox");
    return rows.sort((a, b) => a.seq - b.seq).map((row) => row.op);
  }

  async addToOutbox(op: Op): Promise<void> {
    // Date.now() alone can be the same for two changes in a row.
    this.lastSeq = Math.max(this.lastSeq + 1, Date.now());
    const row = { op_id: op.op_id, seq: this.lastSeq, op };
    const tx = (await this.db).transaction("outbox", "readwrite", {
      // Survive a phone that switches off right after a tap.
      durability: "strict",
    });
    await Promise.all([tx.store.put(row), tx.done]);
  }

  async removeFromOutbox(ops: Op[]): Promise<void> {
    const tx = (await this.db).transaction("outbox", "readwrite");
    await Promise.all([...ops.map((op) => tx.store.delete(op.op_id)), tx.done]);
  }

  async loadTokens(): Promise<AuthData | undefined> {
    return (await (await this.db).get("keyval", "tokens")) as AuthData | undefined;
  }

  async saveTokens(tokens: AuthData | null): Promise<void> {
    const db = await this.db;
    await (tokens ? db.put("keyval", tokens, "tokens") : db.delete("keyval", "tokens"));
  }
}
