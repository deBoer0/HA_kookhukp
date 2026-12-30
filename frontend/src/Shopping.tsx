import { useState } from "react";
import type { Purchase } from "./amounts";
import { type Item, newId, type Product, type Shop } from "./model";
import { AddPurchase, EditPurchase, findItem, pick } from "./purchase";
import { groupByShop, NO_SHOP, placeInShop, productOfItem } from "./groups";
import { Header, Icon, icons, useShell } from "./shell";
import { type DragHandle, useDrag } from "./useDrag";

export function Shopping() {
  const { state, sync, showToast, navigate } = useShell();
  const [editing, setEditing] = useState<string | null>(null);
  /** Chosen while editing. Undefined: not changed. */
  const [chosenShop, setChosenShop] = useState<string | null>();
  const drag = useDrag((id, { target, before }) => {
    const item = state.items.find((row) => row.id === id);
    if (item) {
      move(item, target || null, before);
    }
  });

  const shops = state.cookbook?.shops ?? [];
  const products = state.cookbook?.products ?? [];
  const open = state.items.filter((item) => !item.checked);
  const checked = state.items.filter((item) => item.checked);
  const groups = groupByShop(open, products, shops);
  const shopOf = (item: Item) =>
    groupByShop([item], products, shops).find((group) => group.items.length)!.shop;
  const dragged = open.find((item) => item.id === drag.id);

  const edit = (id: string | null) => {
    setChosenShop(undefined);
    setEditing(id);
  };

  const move = (item: Item, shopId: string | null, next: string | null) => {
    const shop = shops.find((other) => other.id === shopId) ?? null;
    const inShop = groups.find((group) => group.shop === shop)!.items;
    const before = shopOf(item);
    if (shop === before) {
      const at = inShop.indexOf(item);
      if (!shop || (inShop[at + 1]?.id ?? null) === next) {
        return;
      }
    }
    const change = placeInShop(item, shopId, next, inShop, products);
    sync.change(change);
    if (shop === before) {
      // Easy to drag back, and it would be in the way when putting more in order.
      return;
    }
    const position = (productOfItem(item, products) ?? item).shop_position ?? null;
    showToast({
      text: shop ? `${item.name} staat nu bij ${shop.name}.` : `${item.name} heeft geen winkel meer.`,
      undo: () =>
        sync.change({
          type: "shop",
          id: item.id,
          product_id: change.product_id,
          shop_id: before?.id ?? null,
          position: before && position,
        }),
    });
  };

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
          edit(null);
          // Only what changed, so a change of the other phone survives.
          const changes = {
            ...(name !== item.name && { name }),
            ...((purchase.quantity !== item.quantity || purchase.count !== item.count) &&
              purchase),
          };
          if (Object.keys(changes).length) {
            sync.change({ type: "edit", id: item.id, product_id: product?.id, ...changes });
          }
          if (chosenShop !== undefined) {
            const product_id = (product ?? productOfItem({ ...item, name }, products))?.id;
            sync.change({ type: "shop", id: item.id, product_id, shop_id: chosenShop });
          }
        }}
        onRemove={() => {
          edit(null);
          remove([item], `${item.name} verwijderd.`);
        }}
        onCancel={() => edit(null)}
      >
        <ShopChips
          shops={shops}
          value={chosenShop === undefined ? (shopOf(item)?.id ?? null) : chosenShop}
          onChange={setChosenShop}
        />
      </EditPurchase>
    ) : (
      <Row
        key={item.id}
        item={item}
        users={state.users}
        onToggle={() => sync.change({ type: "check", id: item.id, checked: !item.checked })}
        onEdit={() => edit(item.id)}
        dragging={item.id === drag.id}
        dropBefore={drag.over?.before === item.id && drag.over.target !== ""}
        handle={item.checked || shops.length === 0 ? undefined : drag.handle(item.id)}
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
  
        {shops.length === 0 && open.length > 0 && (
          <ul aria-label="Nog te kopen">{open.map(row)}</ul>
        )}
        {shops.length > 0 &&
          groups
            // While dragging, every shop is a place to go to.
            .filter((group) => group.items.length > 0 || dragged)
            .map(({ shop, items }) => (
              <section
                key={shop?.id ?? ""}
                ref={drag.target(shop?.id ?? "")}
                className={dragged && drag.over?.target === (shop?.id ?? "") ? "shop over" : "shop"}
              >
                <h2>{shop?.name ?? NO_SHOP}</h2>
                {!shop && items.length > 0 && (
                  <p className="hint">
                    Sleep een product aan de streepjes naar de winkel waar je het koopt, op de plek
                    waar het daar ongeveer ligt. De app onthoudt dat voor de volgende keer.
                  </p>
                )}
                <ul
                  aria-label={shop?.name ?? NO_SHOP}
                  className={!shop ? "drop-in" : drag.over?.before === null ? "drop-last" : undefined}
                >
                  {items.map(row)}
                </ul>
              </section>
            ))}
  
        {checked.length > 0 && (
          <section>
            <div className="section-head">
              <h2>In de kar ({checked.length})</h2>
              <button
                type="button"
                className="text"
                onClick={() => navigate({ page: "put-away" })}
              >
                Opruimen
              </button>
            </div>
            <ul aria-label="In de kar">{checked.map(row)}</ul>
          </section>
        )}

        {state.cookbook && (
          <p className="spaced">
            <button type="button" className="text" onClick={() => navigate({ page: "shops" })}>
              Winkels aanpassen
            </button>
          </p>
        )}

        {dragged && (
          <div className="ghost" ref={drag.ghost} aria-hidden="true">
            {dragged.name}
          </div>
        )}
      </main>
    </>
  );
}

interface ShopChipsProps {
  shops: Shop[];
  value: string | null;
  onChange: (shopId: string | null) => void;
}

/** The way to another shop without dragging. */
function ShopChips({ shops, value, onChange }: ShopChipsProps) {
  if (shops.length === 0) {
    return null;
  }
  return (
    <div className="chips" role="group" aria-label="Winkel">
      {shops.map((shop) => (
        <button
          key={shop.id}
          type="button"
          className="chip"
          aria-pressed={shop.id === value}
          onClick={() => onChange(shop.id === value ? null : shop.id)}
        >
          {shop.name}
        </button>
      ))}
    </div>
  );
}

interface RowProps {
  item: Item;
  users: Record<string, string>;
  onToggle: () => void;
  onEdit: () => void;
  dragging: boolean;
  /** What is dragged goes right above this. */
  dropBefore: boolean;
  handle?: DragHandle;
}

function Row({ item, users, onToggle, onEdit, dragging, dropBefore, handle }: RowProps) {
  const person = item.checked
    ? item.checked_by && users[item.checked_by] && `Gepakt door ${users[item.checked_by]}`
    : item.added_by && users[item.added_by] && `Van ${users[item.added_by]}`;
  const className = item.checked ? "checked" : dragging ? "dragging" : dropBefore && "drop-before";
  return (
    <li className={className || undefined} data-row={item.id}>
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
      {handle && (
        // Only for a finger or a mouse. The same choice is behind the pencil.
        <span className="handle" aria-hidden="true" {...handle}>
          <Icon path={icons.drag} />
        </span>
      )}
    </li>
  );
}
