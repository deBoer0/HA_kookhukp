import { createContext, type ReactNode, useContext } from "react";
import type { Kind, Slot } from "./model";
import type { State, Sync } from "./sync";

export type View =
  | { page: "shopping" | "products" | "weekly" | "make-list" | "stock" | "put-away" | "shops" }
  /** Only in the app on one phone. */
  | { page: "settings" }
  | { page: "import-recipe" }
  | { page: "scan"; mode?: ScanMode }
  /** The week that starts on this monday, or the current one. */
  | { page: "planning"; week?: string }
  /** Only those for this meal. */
  | { page: "recipes"; kind?: Kind }
  | { page: "recipe"; id: string; servings?: number }
  /** For cook this is the meal. */
  | { page: "stock-product" | "leftover" | "cook"; id: string }
  /** Without an id this is for a new one. The rest is what was filled in already. */
  | ({ page: "edit-meal"; id?: string } & MealStart)
  | { page: "edit-product"; id?: string }
  /** Copy is the recipe to make a variant of, for the meal form if new_id is given. */
  | { page: "edit-recipe"; id?: string; copy?: string; new_id?: string; kind?: Kind; imported?: boolean };

/** What a scan does: put it away, throw it away, or look whether the stock is right. */
export type ScanMode = "in" | "empty" | "check";

export interface MealStart {
  date?: string;
  slot?: Slot;
  sauces?: string[];
  servings?: number;
  recipe?: string;
  /** The id of a variant that is being made; if that is saved, it is the choice. */
  variant?: string;
}

export interface Toast {
  text: string;
  undo?: () => void;
}

/** A page as the site sent it. */
export interface WebPage {
  /** In base64, because only the page itself says which characters these are. */
  body: string;
  content_type: string;
}

/** What the app on one phone can ask of Android. */
export interface Phone {
  /** Whether the reminders can be seen. */
  notificationsAllowed: () => boolean;
  openNotificationSettings: () => void;
  shareFile: (name: string, text: string) => void;
  /** Get a page from a website. */
  readPage: (url: string) => Promise<WebPage>;
  /** Let the user choose where to keep a copy. False if they did not. */
  saveBackup: (name: string) => Promise<boolean>;
  /** Let the user choose a copy, and use that instead of what is here now. */
  restoreBackup: () => Promise<boolean>;
}

/** What every page needs from the app around it. */
export interface Shell {
  sync: Sync;
  state: State;
  showToast: (toast: Toast) => void;
  /** Replace: the back button skips the current page. */
  navigate: (view: View, replace?: boolean) => void;
  back: () => void;
  onMenu?: () => void;
  /** Only in the app on one phone, which has no connection to show. */
  phone?: Phone;
}

export const ShellContext = createContext<Shell | null>(null);

export function useShell(): Shell {
  const shell = useContext(ShellContext);
  if (!shell) {
    throw new Error("Page is not inside the app");
  }
  return shell;
}

export const icons = {
  add: "M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6z",
  back: "M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20z",
  cart: "M7 18a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM1 2v2h2l3.6 7.6-1.4 2.4c-.7 1.3.3 3 1.8 3h12v-2H7.4l1.1-2h7.5c.7 0 1.4-.4 1.7-1L21.3 5H5.2l-.9-2zm16 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4z",
  check: "M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z",
  close:
    "M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z",
  edit: "M3 17.2V21h3.8L17.8 9.9l-3.7-3.7zM20.7 7a1 1 0 0 0 0-1.4l-2.3-2.3a1 1 0 0 0-1.4 0l-1.8 1.8 3.7 3.7z",
  menu: "M3 6h18v2H3zm0 5h18v2H3zm0 5h18v2H3z",
  calendar:
    "M19 4h-1V2h-2v2H8V2H6v2H5a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 16H5V10h14zm0-12H5V6h14z",
  previous: "M15.4 7.4 14 6l-6 6 6 6 1.4-1.4L10.8 12z",
  next: "M9.4 6 8 7.4l4.6 4.6L8 16.6 9.4 18l6-6z",
  recipes:
    "M11 9H9V2H7v7H5V2H3v7c0 2.1 1.7 3.8 3.8 4v9h2.5v-9c2-.2 3.7-1.9 3.7-4V2h-2zm5-3v8h2.5v8H21V2c-2.8 0-5 2.2-5 4z",
  stock:
    "M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm1 2v6h14V5zm0 8v6h14v-6zm5-6h4v2h-4zm0 8h4v2h-4z",
  drag: "M4 7h16v2H4zm0 4h16v2H4zm0 4h16v2H4z",
  remove: "M5 11h14v2H5z",
  scan: "M3 5h2v14H3zm4 0h1v14H7zm3 0h3v14h-3zm5 0h1v14h-1zm3 0h3v14h-3z",
  light: "M7 2v11h3v9l7-12h-4l4-8z",
  settings:
    "M3 17v2h6v-2zm0-12v2h10V5zm10 16v-2h8v-2h-8v-2h-2v6zM7 9v2H3v2h4v2h2V9zm14 4v-2H11v2zm-6-4h2V7h4V5h-4V3h-2z",
};

interface HeaderProps {
  title: string;
  /** Show an arrow to the previous page. */
  withBack?: boolean;
  /** Instead of the state of the connection, which is still shown if it is lost. */
  children?: ReactNode;
}

export function Header({ title, withBack, children }: HeaderProps) {
  const { state, back, navigate, onMenu, phone } = useShell();
  return (
    <header>
      {withBack ? (
        <button type="button" className="icon" aria-label="Terug" onClick={back}>
          <Icon path={icons.back} />
        </button>
      ) : (
        onMenu && (
          <button type="button" className="icon" aria-label="Menu" onClick={onMenu}>
            <Icon path={icons.menu} />
          </button>
        )
      )}
      <h1>{title}</h1>
      {children ?? (!phone && <SyncStatus state={state} />)}
      {phone && !withBack && (
        <button
          type="button"
          className="icon"
          aria-label="Instellingen"
          onClick={() => navigate({ page: "settings" })}
        >
          <Icon path={icons.settings} />
        </button>
      )}
    </header>
  );
}

function SyncStatus({ state }: { state: State }) {
  const waiting =
    state.pending === 0
      ? ""
      : state.pending === 1
        ? "1 wijziging wacht"
        : `${state.pending} wijzigingen wachten`;

  if (state.status === "online") {
    return <p className="status">{waiting ? "Versturen…" : "Bijgewerkt"}</p>;
  }
  if (state.status === "connecting") {
    return <p className="status">Verbinden…</p>;
  }
  return (
    <p className="status offline">
      <span>{state.status === "login" ? "Niet ingelogd" : "Geen verbinding"}</span>
      {state.lastSync && <span>Stand van {formatTime(state.lastSync)}</span>}
      {waiting && <span>{waiting}</span>}
    </p>
  );
}

/** Shown while a page has nothing to show, because it was never received. */
export function NoData() {
  const { state, phone } = useShell();
  if (!state.loaded || state.status === "login") {
    return null;
  }
  if (phone) {
    return <p className="empty">Gegevens openen…</p>;
  }
  return (
    <p className="empty">
      {state.status === "offline"
        ? "Dit staat nog niet op deze telefoon. Het komt zodra er verbinding is."
        : "Gegevens ophalen…"}
    </p>
  );
}

export function Icon({ path }: { path: string }) {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="currentColor">
      <path d={path} />
    </svg>
  );
}

function formatTime(timestamp: number): string {
  const date = new Date(timestamp);
  const time = date.toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });
  if (date.toDateString() === new Date().toDateString()) {
    return time;
  }
  const day = date.toLocaleDateString("nl-NL", { day: "numeric", month: "long" });
  return `${day}, ${time}`;
}
