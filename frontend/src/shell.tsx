import { createContext, type ReactNode, useContext } from "react";
import type { State, Sync } from "./sync";

export type View =
  | { page: "shopping" | "recipes" | "products" }
  | { page: "recipe"; id: string }
  /** Without an id this is for a new one. */
  | { page: "edit-recipe" | "edit-product"; id?: string };

export interface Toast {
  text: string;
  undo?: () => void;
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
  close: "M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z",
  edit: "M3 17.2V21h3.8L17.8 9.9l-3.7-3.7zM20.7 7a1 1 0 0 0 0-1.4l-2.3-2.3a1 1 0 0 0-1.4 0l-1.8 1.8 3.7 3.7z",
  menu: "M3 6h18v2H3zm0 5h18v2H3zm0 5h18v2H3z",
  next: "M9.4 6 8 7.4l4.6 4.6L8 16.6 9.4 18l6-6z",
  recipes:
    "M11 9H9V2H7v7H5V2H3v7c0 2.1 1.7 3.8 3.8 4v9h2.5v-9c2-.2 3.7-1.9 3.7-4V2h-2zm5-3v8h2.5v8H21V2c-2.8 0-5 2.2-5 4z",
  remove: "M5 11h14v2H5z",
};

interface HeaderProps {
  title: string;
  /** Show an arrow to the previous page. */
  withBack?: boolean;
  /** Instead of the state of the connection, which is still shown if it is lost. */
  children?: ReactNode;
}

export function Header({ title, withBack, children }: HeaderProps) {
  const { state, back, onMenu } = useShell();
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
      {children ?? <SyncStatus state={state} />}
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
  const { state } = useShell();
  if (!state.loaded || state.status === "login") {
    return null;
  }
  return (
    <p className="empty">
      {state.status === "offline"
        ? "De recepten staan nog niet op deze telefoon. Ze komen zodra er verbinding is."
        : "Recepten ophalen…"}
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
