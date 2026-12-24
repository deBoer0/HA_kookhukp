import { type FormEvent, useRef, useState } from "react";
import { type Item, newId, sameName } from "./model";
import { Header, Icon, icons, useShell } from "./shell";

export function Shopping() {
  const { state, sync, showToast } = useShell();
  const [editing, setEditing] = useState<string | null>(null);

  const open = state.items.filter((item) => !item.checked);
  const checked = state.items.filter((item) => item.checked);

  /** Returns whether the fields can be emptied. */
  const add = (name: string, quantity: string): boolean => {
    const existing = state.items.find((item) => sameName(item.name, name));
    if (existing && !existing.checked) {
      const amount = existing.quantity && ` (${existing.quantity})`;
      showToast({ text: `${existing.name} staat al op de lijst${amount}.` });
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
    showToast({ text, undo: () => sync.change({ type: "restore", ids }) });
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
    <>
      <Header title="Boodschappen" />
      <main>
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
    </>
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
        <Icon path={icons.add} />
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
        <Icon path={icons.edit} />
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
