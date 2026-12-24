import { useState } from "react";
import type { Purchase } from "./amounts";
import { type Item, newId, type Product } from "./model";
import { AddPurchase, EditPurchase, findItem, pick } from "./purchase";
import { Header, Icon, icons, useShell } from "./shell";

export function Shopping() {
  const { state, sync, showToast } = useShell();
  const [editing, setEditing] = useState<string | null>(null);

  const products = state.cookbook?.products ?? [];
  const open = state.items.filter((item) => !item.checked);
  const checked = state.items.filter((item) => item.checked);

  /** Returns whether the fields can be emptied. */
  const add = (name: string, purchase: Purchase, product: Product | undefined): boolean => {
    const existing = findItem(state.items, name, product);
    if (existing && !existing.checked) {
      const amount = existing.quantity && ` (${existing.quantity})`;
      showToast({ text: `${existing.name} staat al op de lijst${amount}.` });
      return false;
    }
    if (existing) {
      sync.change({ type: "check", id: existing.id, checked: false });
      sync.change({ type: "edit", id: existing.id, product_id: product?.id, ...purchase });
    } else {
      sync.change({ type: "add", id: newId(), name, product_id: product?.id, ...purchase });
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
      <EditPurchase
        key={item.id}
        products={products}
        name={item.name}
        purchase={pick(item)}
        onSave={(name, purchase, product) => {
          setEditing(null);
          // Only what changed, so a change of the other phone survives.
          const changes = {
            ...(name !== item.name && { name }),
            ...((purchase.quantity !== item.quantity || purchase.count !== item.count) &&
              purchase),
          };
          if (Object.keys(changes).length) {
            sync.change({ type: "edit", id: item.id, product_id: product?.id, ...changes });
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
      <AddPurchase products={products} placeholder="Wat heb je nodig?" onAdd={add} />
  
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
          {item.checked && <Icon path={icons.check} />}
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
