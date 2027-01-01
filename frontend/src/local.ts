import type { Connection } from "home-assistant-js-websocket";
import type { Phone } from "./shell";

/** What Android adds to the page; see MainActivity.kt. */
export interface Android {
  /** The answer comes later, through kookhulpAnswer. */
  ask(id: number, message: string): void;
  notificationsAllowed(): boolean;
  openNotificationSettings(): void;
}

interface Answer {
  result?: unknown;
  error?: string;
}

declare global {
  interface Window {
    kookhulpAndroid: Android;
    kookhulpAnswer: (id: number, answer: Answer) => void;
    kookhulpChanged: (changes: object) => void;
  }
}

/**
 * The database on this phone, in the shape of a connection with Home Assistant.
 *
 * That way everything else in the app is the same for both.
 */
export class LocalConnection {
  readonly connected = true;
  private lastId = 0;
  private waiting = new Map<number, { resolve: (result: unknown) => void; reject: (error: unknown) => void }>();
  private onEvent?: (event: object) => void;

  constructor(private android: Android) {
    window.kookhulpAnswer = (id, { result, error }) => {
      const question = this.waiting.get(id);
      this.waiting.delete(id);
      if (error === undefined) {
        question?.resolve(result);
      } else {
        question?.reject({ code: error });
      }
    };
    // The button on a reminder also works while the app is open.
    window.kookhulpChanged = (changes) => this.onEvent?.({ type: "changes", ...changes });
  }

  sendMessagePromise(message: object): Promise<unknown> {
    const id = ++this.lastId;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.android.ask(id, JSON.stringify(message));
    });
  }

  async subscribeMessage(onEvent: (event: object) => void, message: object): Promise<() => Promise<void>> {
    const all = (await this.sendMessagePromise(message)) as object;
    this.onEvent = onEvent;
    onEvent({ type: "list", users: {}, ...all });
    return async () => {
      if (this.onEvent === onEvent) {
        this.onEvent = undefined;
      }
    };
  }

  async ping(): Promise<void> {}

  // Nothing ever happens to this connection.
  addEventListener(): void {}
}

export const connectLocal = async (android: Android): Promise<Connection> =>
  new LocalConnection(android) as unknown as Connection;

export const phoneOf = (android: Android): Phone => ({
  notificationsAllowed: () => android.notificationsAllowed(),
  openNotificationSettings: () => android.openNotificationSettings(),
});
