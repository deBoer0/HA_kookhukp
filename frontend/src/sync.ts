import { type Connection, ERR_INVALID_AUTH } from "home-assistant-js-websocket";
import {
  applyOps,
  byId,
  byMoment,
  byName,
  type Change,
  type CookbookRequest,
  type CookbookRows,
  type Item,
  type Items,
  mergeRows,
  newId,
  type Op,
} from "./model";
import { applyStockOps } from "./lots";
import { applyShopOps } from "./groups";
import { applyBarcodeOps } from "./scan";
import type { Phone, WebPage } from "./shell";
import type { Storage } from "./storage";

export type Status = "connecting" | "online" | "offline" | "login";

export interface State {
  /** False until the phone has read its own copy. */
  loaded: boolean;
  status: Status;
  items: Item[];
  /** In alphabetical order, or null if this phone never received them. */
  cookbook: CookbookRows | null;
  users: Record<string, string>;
  /** Number of changes that the server does not have yet. */
  pending: number;
  /** Last moment at which this phone certainly had the current list. */
  lastSync: number | null;
  problem: "storage" | "rejected" | null;
}

type ServerEvent = CookbookRows & { items: Item[] } & (
    { type: "list"; users: Record<string, string> } | { type: "changes" }
  );

/** Why a product or recipe was not saved. */
export class RequestError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

interface Options {
  /**
   * Whether this connection is ours. The panel borrows the connection of Home
   * Assistant, and must not break it off.
   */
  ownsConnection: boolean;
  /** The data is on this phone, so reception does not matter. */
  local?: boolean;
  timeout?: number;
  retryDelay?: number;
  pingInterval?: number;
}

const BATCH_SIZE = 200;

type RowMaps = {
  [Kind in keyof CookbookRows]: ReadonlyMap<string, CookbookRows[Kind][number]>;
};

/** A phone can still have saved less kinds than there are now. */
const toMaps = (rows: Partial<CookbookRows>): RowMaps => ({
  products: byId(
    (rows.products ?? []).map((product) => ({
      // A phone can also have saved products from before there was a stock.
      ...{ always_there: false, counted: true, reorder: "never", minimum: null },
      ...{ thaw_hours: null, opened_days: null, last_place: null, teaspoon: null },
      ...{ shop_id: null, shop_position: null },
      ...product,
    })),
  ),
  recipes: byId(rows.recipes ?? []),
  meals: byId((rows.meals ?? []).map((meal) => ({ ...{ cooked: false }, ...meal }))),
  weekly: byId(rows.weekly ?? []),
  stock: byId(rows.stock ?? []),
  shops: byId(rows.shops ?? []),
  settings: byId(rows.settings ?? []),
  barcodes: byId(rows.barcodes ?? []),
});

const existing = <T extends { removed: boolean }>(rows: ReadonlyMap<string, T>): T[] =>
  [...rows.values()].filter((row) => !row.removed);

/**
 * Keeps the list on this phone equal to the one on the server.
 *
 * A change is first saved on the phone and shown right away. It goes to the
 * server as soon as there is a connection, and is only forgotten here once the
 * server has confirmed it.
 */
export class Sync {
  private server: Items = new Map();
  /** Also what has been removed, unlike the cookbook that we show. */
  private rows: RowMaps = toMaps({});
  private cookbook: CookbookRows | null = null;
  private outbox: Op[] = [];
  private users: Record<string, string> = {};
  private lastSync: number | null = null;
  private status: Status = "connecting";
  private problem: State["problem"] = null;
  private loaded = false;

  private connection?: Connection;
  private connecting = false;
  private sending = false;
  /** Goes up with every new subscription; answers to older ones are ignored. */
  private attempt = 0;
  private unsubscribe?: () => Promise<void>;
  private retryTimer?: ReturnType<typeof setTimeout>;

  private listeners = new Set<() => void>();
  private state: State = this.buildState();

  private readonly timeout: number;
  private readonly retryDelay: number;

  constructor(
    readonly storage: Storage,
    private connect: () => Promise<Connection>,
    private options: Options,
  ) {
    this.timeout = options.timeout ?? 10_000;
    this.retryDelay = options.retryDelay ?? 5_000;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getState = () => this.state;

  async start(): Promise<void> {
    try {
      const [cached, cookbook, outbox] = await Promise.all([
        this.storage.loadCached(),
        this.storage.loadCookbook(),
        this.storage.loadOutbox(),
      ]);
      if (cached) {
        this.server = byId(cached.items);
        this.users = cached.users;
        this.lastSync = cached.lastSync;
      }
      if (cookbook) {
        this.rows = toMaps(cookbook);
        this.cookbookChanged();
      }
      this.outbox = [...outbox, ...this.outbox];
    } catch (err) {
      this.storageFailed(err);
    }
    this.loaded = true;
    this.update();

    if (!this.options.local) {
      window.addEventListener("online", this.wakeUp);
      window.addEventListener("offline", this.connectionFailed);
    }
    document.addEventListener("visibilitychange", this.wakeUp);
    setInterval(this.wakeUp, this.options.pingInterval ?? 20_000);
    await this.openConnection();
  }

  change(change: Change): void {
    const op: Op = { ...change, op_id: newId() };
    this.outbox = [...this.outbox, op];
    this.problem = null;
    this.update();
    this.storage.addToOutbox(op).catch(this.storageFailed);
    void this.send();
  }

  /**
   * Save or remove something other than an item of the list. This does not wait for a
   * connection, because two versions of a whole recipe cannot be combined. Returns what
   * has changed.
   */
  async request(message: CookbookRequest): Promise<CookbookRows> {
    if (!this.connection || this.status !== "online") {
      throw new RequestError("offline");
    }
    let changed: CookbookRows;
    try {
      changed = await this.withTimeout(
        this.connection.sendMessagePromise<CookbookRows>({ ...message }),
      );
    } catch (err) {
      if (err instanceof TimeoutError) {
        this.connectionFailed();
        throw new RequestError("offline");
      }
      const code = (err as { code?: unknown } | undefined)?.code;
      // The library itself uses numbers, for example for a lost connection.
      throw new RequestError(typeof code === "string" ? code : "offline");
    }
    this.mergeCookbook(changed);
    this.update();
    return changed;
  }

  /** Get a page from a website, which a page in a browser cannot do by itself. */
  async readPage(url: string, phone?: Phone): Promise<WebPage> {
    if (!this.connection || (!phone && this.status !== "online")) {
      throw new RequestError("offline");
    }
    const answer = phone
      ? phone.readPage(url)
      : this.connection.sendMessagePromise<WebPage>({ type: "kookhulp/page/read", url });
    try {
      // A slow site says nothing about our own connection.
      return await this.withTimeout(answer, 40_000);
    } catch (err) {
      const code = (err as { code?: unknown } | undefined)?.code;
      throw new RequestError(
        err instanceof TimeoutError ? "page_unreachable" : typeof code === "string" ? code : "offline",
      );
    }
  }

  private mergeCookbook(changed: Partial<CookbookRows>): void {
    const { products = [], recipes = [], meals = [], weekly = [] } = changed;
    const { stock = [], shops = [], settings = [], barcodes = [] } = changed;
    const all = [products, recipes, meals, weekly, stock, shops, settings, barcodes];
    if (all.some((rows) => rows.length)) {
      this.rows = {
        products: mergeRows(this.rows.products, products),
        recipes: mergeRows(this.rows.recipes, recipes),
        meals: mergeRows(this.rows.meals, meals),
        weekly: mergeRows(this.rows.weekly, weekly),
        stock: mergeRows(this.rows.stock, stock),
        shops: mergeRows(this.rows.shops, shops),
        settings: mergeRows(this.rows.settings, settings),
        barcodes: mergeRows(this.rows.barcodes, barcodes),
      };
      this.saveCookbook();
    }
  }

  private saveCookbook(): void {
    this.cookbookChanged();
    this.storage.saveCookbook(this.cookbook!).catch(this.storageFailed);
  }

  private cookbookChanged(): void {
    this.cookbook = {
      products: existing(this.rows.products).sort(byName),
      recipes: existing(this.rows.recipes).sort(byName),
      meals: existing(this.rows.meals).sort(byMoment),
      weekly: existing(this.rows.weekly),
      stock: existing(this.rows.stock),
      shops: existing(this.rows.shops).sort((a, b) => a.position - b.position),
      settings: existing(this.rows.settings),
      barcodes: existing(this.rows.barcodes),
    };
  }

  /** The cookbook with the changes that the server has not confirmed yet. */
  private currentCookbook(): CookbookRows | null {
    if (!this.cookbook || this.outbox.length === 0) {
      return this.cookbook;
    }
    const { stock, meals } = applyStockOps(this.rows.stock, this.rows.meals, this.outbox);
    return {
      ...this.cookbook,
      products: applyShopOps(this.cookbook.products, this.outbox),
      stock: existing(stock),
      meals: existing(meals).sort(byMoment),
      barcodes: existing(applyBarcodeOps(this.rows.barcodes, this.outbox)),
    };
  }

  private async openConnection(): Promise<void> {
    if (this.connecting || this.connection) {
      return;
    }
    this.connecting = true;
    clearTimeout(this.retryTimer);
    try {
      const connection = await this.connect();
      this.connection = connection;
      connection.addEventListener("ready", () => void this.openSubscription());
      connection.addEventListener("disconnected", () => {
        this.attempt++;
        this.unsubscribe = undefined;
        this.setStatus("offline");
      });
      connection.addEventListener("reconnect-error", () => this.setStatus("login"));
    } catch (err) {
      if (err === ERR_INVALID_AUTH) {
        this.setStatus("login");
      } else {
        this.setStatus("offline");
        this.retry(() => this.openConnection());
      }
      return;
    } finally {
      this.connecting = false;
    }
    await this.openSubscription();
  }

  private async openSubscription(): Promise<void> {
    const connection = this.connection;
    if (!connection) {
      return;
    }
    clearTimeout(this.retryTimer);
    const attempt = ++this.attempt;
    this.unsubscribe?.().catch(() => undefined);
    this.unsubscribe = undefined;
    try {
      const unsubscribe = await this.withTimeout(
        connection.subscribeMessage<ServerEvent>(
          (event) => {
            if (attempt === this.attempt) {
              this.receive(event);
            }
          },
          { type: "kookhulp/shopping/subscribe" },
          // We subscribe again ourselves, because this also has to keep trying
          // while Home Assistant is still starting.
          { resubscribe: false },
        ),
      );
      if (attempt === this.attempt) {
        this.unsubscribe = unsubscribe;
      } else {
        unsubscribe().catch(() => undefined);
      }
    } catch (err) {
      if (attempt === this.attempt) {
        this.requestFailed(err);
      }
    }
  }

  private receive(event: ServerEvent): void {
    if (event.type === "list") {
      this.server = byId(event.items);
      this.rows = toMaps(event);
      this.saveCookbook();
      this.users = event.users;
      this.status = "online";
    } else {
      this.server = mergeRows(this.server, event.items);
      this.mergeCookbook(event);
    }
    this.confirmCurrent();
    this.update();
    void this.send();
  }

  private async send(): Promise<void> {
    if (this.sending) {
      return;
    }
    this.sending = true;
    try {
      while (this.connection && this.status === "online" && this.outbox.length) {
        const batch = this.outbox.slice(0, BATCH_SIZE);
        const result = await this.withTimeout(
          this.connection.sendMessagePromise<
            Pick<CookbookRows, "products" | "stock" | "meals" | "barcodes"> & {
              items: Item[];
              rejected: string[];
            }
          >({
            type: "kookhulp/shopping/apply",
            ops: batch,
          }),
        );
        this.server = mergeRows(this.server, result.items);
        const { products, stock, meals, barcodes } = result;
        this.mergeCookbook({ products, stock, meals, barcodes });
        const sent = new Set(batch.map((op) => op.op_id));
        this.outbox = this.outbox.filter((op) => !sent.has(op.op_id));
        if (result.rejected.length) {
          this.problem = "rejected";
        }
        // First save the result, so a phone that stops in between has the
        // change twice instead of not at all.
        await this.confirmCurrent();
        await this.storage.removeFromOutbox(batch).catch(this.storageFailed);
        this.update();
      }
    } catch (err) {
      this.requestFailed(err);
    } finally {
      this.sending = false;
    }
  }

  /** Check the connection, or try to get one back. */
  private wakeUp = async (): Promise<void> => {
    if (document.visibilityState === "hidden" || this.status === "login") {
      return;
    }
    if (!this.connection) {
      await this.openConnection();
    } else if (this.status === "online") {
      try {
        await this.withTimeout(this.connection.ping());
        this.confirmCurrent();
        this.update();
      } catch (err) {
        this.requestFailed(err);
      }
    } else if (this.connection.connected) {
      await this.openSubscription();
    }
  };

  private requestFailed(err: unknown): void {
    if (err instanceof TimeoutError) {
      this.connectionFailed();
      return;
    }
    // Home Assistant answers but Kookhulp does not, for example during a
    // restart. If the connection is lost, the "ready" event comes later.
    console.warn("Kookhulp: request failed", err);
    this.setStatus("offline");
    this.retry(() => this.openSubscription());
  }

  /** Without reception a socket can look open for minutes. Do not wait. */
  private connectionFailed = (): void => {
    if (this.status === "login") {
      return;
    }
    this.attempt++;
    this.setStatus("offline");
    if (this.options.ownsConnection) {
      this.connection?.reconnect(true);
    } else {
      this.retry(() => this.openSubscription());
    }
  };

  private retry(action: () => Promise<void>): void {
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      if (this.connection && !this.connection.connected) {
        return;
      }
      void action();
    }, this.retryDelay);
  }

  private withTimeout<T>(promise: Promise<T>, time = this.timeout): Promise<T> {
    let timer: ReturnType<typeof setTimeout>;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new TimeoutError()), time);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }

  private confirmCurrent(): Promise<void> {
    this.lastSync = Date.now();
    return this.storage
      .saveCached({
        items: [...this.server.values()],
        users: this.users,
        lastSync: this.lastSync,
      })
      .catch(this.storageFailed);
  }

  private storageFailed = (err: unknown): void => {
    console.error("Kookhulp: cannot save on this phone", err);
    this.problem = "storage";
    this.update();
  };

  private setStatus(status: Status): void {
    this.status = status;
    this.update();
  }

  private update(): void {
    this.state = this.buildState();
    this.listeners.forEach((listener) => listener());
  }

  private buildState(): State {
    return {
      loaded: this.loaded,
      status: this.status,
      items: [...applyOps(this.server, this.outbox).values()]
        .filter((item) => !item.removed)
        .sort((a, b) => a.added_at - b.added_at),
      cookbook: this.currentCookbook(),
      users: this.users,
      pending: this.outbox.length,
      lastSync: this.lastSync,
      problem: this.problem,
    };
  }
}

class TimeoutError extends Error {}
