import { type FormEvent, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { type Item, newId, sameName } from "./model";
import type { State, Sync } from "./sync";

interface Props {
  sync: Sync;
  onLogin?: () => void;
  onMenu?: () => void;
}

interface Toast {
  text: string;
  undo?: () => void;
}

export function App({ sync, onLogin, onMenu }: Props) {
  const state = useSyncExternalStore(sync.subscribe, sync.getState);
  const [editing, setEditing] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);

  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(null), 7000);
      return () => clearTimeout(timer);
    }
  }, [toast]);

  const open = state.items.filter((item) => !item.checked);
  const checked = state.items.filter((item) => item.checked);

  /** Returns whether the fields can be emptied. */
  const add = (name: string, quantity: string): boolean => {
    const existing = state.items.find((item) => sameName(item.name, name));
    if (existing && !existing.checked) {
      const amount = existing.quantity && ` (${existing.quantity})`;
      setToast({ text: `${existing.name} staat al op de lijst${amount}.` });
      return false;
    }
    if (existing) {
      sync.change({ type: "check", id: existing.id, checked: false });
      if (existing.quantity !== quantity) {
        sync.change({ type: "edit", id: existing.id, quantity });
      }
    } else {
      sync.change({ type: "add", id: newId(), name, quantity });
    }
    return true;
  };

  const remove = (items: Item[], text: string) => {
    const ids = items.map((item) => item.id);
    sync.change({ type: "remove", ids });
    setToast({ text, undo: () => sync.change({ type: "restore", ids }) });
  };

  const row = (item: Item) =>
    editing === item.id ? (
      <EditRow
        key={item.id}
        item={item}
        onSave={(name, quantity) => {
          setEditing(null);
          const changes = {
            ...(name !== item.name && { name }),
            ...(quantity !== item.quantity && { quantity }),
          };
          if (Object.keys(changes).length) {
            sync.change({ type: "edit", id: item.id, ...changes });
          }
        }}
        onRemove={() => {
          setEditing(null);
          remove([item], `${item.name} verwijderd.`);
        }}
        onCancel={() => setEditing(null)}
      />
    ) : (
      <Row
        key={item.id}
        item={item}
        users={state.users}
        onToggle={() => sync.change({ type: "check", id: item.id, checked: !item.checked })}
        onEdit={() => setEditing(item.id)}
      />
    );

  return (
    <div className="app">
      <header>
        {onMenu && (
          <button type="button" className="icon" aria-label="Menu" onClick={onMenu}>
            <Icon path="M3 6h18v2H3zm0 5h18v2H3zm0 5h18v2H3z" />
          </button>
        )}
        <h1>Boodschappen</h1>
        <SyncStatus state={state} />
      </header>

      <main>
        {state.problem === "storage" && (
          <p className="notice warning" role="alert">
            Deze telefoon kan niets bewaren. Zonder bereik gaan wijzigingen verloren zodra je de
            app sluit.
          </p>
        )}
        {state.problem === "rejected" && (
          <p className="notice warning" role="alert">
            Een wijziging is geweigerd door de server en niet opgeslagen. Controleer de lijst.
          </p>
        )}
        {state.status === "login" && onLogin && (
          <div className="notice">
            <p>
              {state.pending || state.items.length
                ? "Je bent uitgelogd. Je lijst en wijzigingen blijven op deze telefoon staan."
                : "Log in met je eigen Home Assistant-account om de lijst te delen."}
            </p>
            <button type="button" className="primary" onClick={onLogin}>
              Inloggen
            </button>
          </div>
        )}

        <AddForm onAdd={add} />

        {state.loaded && state.items.length === 0 && state.status !== "login" && (
          <p className="empty">
            {state.lastSync
              ? "De lijst is leeg. Voeg hierboven toe wat je nodig hebt."
              : state.status === "offline"
                ? "Er is nog geen lijst op deze telefoon. Die komt zodra er verbinding is."
                : "Lijst ophalen…"}
          </p>
        )}

        {open.length > 0 && <ul aria-label="Nog te kopen">{open.map(row)}</ul>}

        {checked.length > 0 && (
          <section>
            <div className="section-head">
              <h2>In de kar ({checked.length})</h2>
              <button
                type="button"
                className="text"
                onClick={() =>
                  remove(
                    checked,
                    checked.length === 1
                      ? "1 product opgeruimd."
                      : `${checked.length} producten opgeruimd.`,
                  )
                }
              >
                Opruimen
              </button>
            </div>
            <ul aria-label="In de kar">{checked.map(row)}</ul>
          </section>
        )}
      </main>

      {toast && (
        <div className="toast" role="status">
          <span>{toast.text}</span>
          {toast.undo && (
            <button
              type="button"
              onClick={() => {
                toast.undo?.();
                setToast(null);
              }}
            >
              Ongedaan maken
            </button>
          )}
        </div>
      )}
    </div>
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
      {state.lastSync && <span>Lijst van {formatTime(state.lastSync)}</span>}
      {waiting && <span>{waiting}</span>}
    </p>
  );
}

function AddForm({ onAdd }: { onAdd: (name: string, quantity: string) => boolean }) {
  const [name, setName] = useState("");
  const [quantity, setQuantity] = useState("");
  const nameInput = useRef<HTMLInputElement>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() && onAdd(name.trim(), quantity.trim())) {
      setName("");
      setQuantity("");
    }
    nameInput.current?.focus();
  };

  return (
    <form className="add" onSubmit={submit}>
      <input
        ref={nameInput}
        className="name"
        aria-label="Product"
        placeholder="Wat heb je nodig?"
        value={name}
        maxLength={200}
        enterKeyHint="done"
        autoComplete="off"
        onChange={(event) => setName(event.target.value)}
      />
      <input
        className="quantity"
        aria-label="Hoeveelheid"
        placeholder="Aantal"
        value={quantity}
        maxLength={100}
        enterKeyHint="done"
        autoComplete="off"
        onChange={(event) => setQuantity(event.target.value)}
      />
      <button type="submit" className="primary" aria-label="Toevoegen">
        <Icon path="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6z" />
      </button>
    </form>
  );
}

interface RowProps {
  item: Item;
  users: Record<string, string>;
  onToggle: () => void;
  onEdit: () => void;
}

function Row({ item, users, onToggle, onEdit }: RowProps) {
  const person = item.checked
    ? item.checked_by && users[item.checked_by] && `Gepakt door ${users[item.checked_by]}`
    : item.added_by && users[item.added_by] && `Van ${users[item.added_by]}`;
  return (
    <li className={item.checked ? "checked" : undefined}>
      <button
        type="button"
        role="checkbox"
        aria-checked={item.checked}
        className="toggle"
        onClick={onToggle}
      >
        <span className="box">
          {item.checked && <Icon path="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z" />}
        </span>
        <span className="label">
          <span className="product">{item.name}</span>
          {person && <span className="person">{person}</span>}
        </span>
        {item.quantity && <span className="amount">{item.quantity}</span>}
      </button>
      <button type="button" className="icon" aria-label={`${item.name} wijzigen`} onClick={onEdit}>
        <Icon path="M3 17.2V21h3.8L17.8 9.9l-3.7-3.7zM20.7 7a1 1 0 0 0 0-1.4l-2.3-2.3a1 1 0 0 0-1.4 0l-1.8 1.8 3.7 3.7z" />
      </button>
    </li>
  );
}

interface EditRowProps {
  item: Item;
  onSave: (name: string, quantity: string) => void;
  onRemove: () => void;
  onCancel: () => void;
}

function EditRow({ item, onSave, onRemove, onCancel }: EditRowProps) {
  const [name, setName] = useState(item.name);
  const [quantity, setQuantity] = useState(item.quantity);
  return (
    <li className="editing">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim()) {
            onSave(name.trim(), quantity.trim());
          }
        }}
      >
        <div className="fields">
          <input
            className="name"
            aria-label="Naam wijzigen"
            value={name}
            maxLength={200}
            autoFocus
            onChange={(event) => setName(event.target.value)}
          />
          <input
            className="quantity"
            aria-label="Hoeveelheid wijzigen"
            placeholder="Aantal"
            value={quantity}
            maxLength={100}
            onChange={(event) => setQuantity(event.target.value)}
          />
        </div>
        <div className="actions">
          <button type="button" className="text danger" onClick={onRemove}>
            Verwijderen
          </button>
          <button type="button" className="text" onClick={onCancel}>
            Annuleren
          </button>
          <button type="submit" className="primary">
            Opslaan
          </button>
        </div>
      </form>
    </li>
  );
}

function Icon({ path }: { path: string }) {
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
