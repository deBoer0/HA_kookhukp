import { useState } from "react";
import { formatPurchase, formatStock, type Purchase } from "./amounts";
import { type Item, findProduct, newId, type Place, type Product } from "./model";
import { readQuantity } from "./lots";
import { EditPurchase, ensureProduct, pick } from "./purchase";
import { requestProblem } from "./Recipes";
import { Header, Icon, icons, useShell } from "./shell";
import { PlaceChips } from "./Stock";

interface Choice {
  keep: boolean;
  purchase: Purchase;
  place: Place;
  best_before: string;
}

/** Put what is in the cart in the stock, and take it off the list. */
export function PutAway() {
  const { state, sync, showToast, navigate } = useShell();
  const [items] = useState(() => state.items.filter((item) => item.checked));
  const [changes, setChanges] = useState<Record<string, Partial<Choice>>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const products = state.cookbook?.products ?? [];

  const productOf = (item: Item) =>
    products.find((product) => product.id === item.product_id) ?? findProduct(products, item.name);
  const choiceOf = (item: Item): Choice => {
    const product = productOf(item);
    return {
      // Nobody keeps track of the bin bags, unless they say so.
      keep: product !== undefined,
      purchase: pick(item),
      place: product?.last_place ?? "pantry",
      best_before: "",
      ...changes[item.id],
    };
  };
  const change = (item: Item, values: Partial<Choice>) =>
    setChanges({ ...changes, [item.id]: { ...changes[item.id], ...values } });

  const save = async () => {
    setBusy(true);
    setProblem(null);
    const kept = items.filter((item) => choiceOf(item).keep);
    // First the new products, because only those can fail.
    const resolved = new Map<string, { product: Product; bought: Purchase }>();
    try {
      for (const item of kept) {
        const { purchase } = choiceOf(item);
        resolved.set(item.id, await ensureProduct(sync, item.name, purchase, productOf(item)));
      }
    } catch (err) {
      setProblem(requestProblem((err as { code: string }).code));
      setBusy(false);
      return;
    }
    const added: string[] = [];
    for (const item of kept) {
      const { product, bought } = resolved.get(item.id)!;
      const { place, best_before } = choiceOf(item);
      const id = newId();
      added.push(id);
      sync.change({
        type: "stock_add",
        id,
        item_id: item.id,
        product_id: product.id,
        place,
        best_before: best_before || null,
        ...readQuantity(bought, product),
      });
    }
    const others = items.filter((item) => !kept.includes(item)).map((item) => item.id);
    if (others.length) {
      sync.change({ type: "remove", ids: others });
    }
    navigate({ page: "shopping" }, true);
    showToast({
      text:
        added.length === 1
          ? "1 product staat in de voorraad."
          : `${added.length} producten staan in de voorraad.`,
      undo: () => {
        if (added.length) {
          sync.change({ type: "stock_remove", ids: added });
        }
        sync.change({ type: "restore", ids: items.map((item) => item.id) });
      },
    });
  };

  const row = (item: Item) => {
    const product = productOf(item);
    const { keep, purchase, place, best_before } = choiceOf(item);
    if (editing === item.id && product) {
      return (
        <EditPurchase
          key={item.id}
          products={products}
          name={product.name}
          fixedName
          // Without anything filled in, start with the usual size.
          purchase={purchase.quantity ? purchase : undefined}
          onSave={(_, changed) => {
            change(item, { purchase: changed, keep: true });
            setEditing(null);
          }}
          onCancel={() => setEditing(null)}
        />
      );
    }
    const lot = product && readQuantity(purchase, product);
    const unknown = keep && product?.counted && lot?.amount === null;
    const amount =
      product && lot && lot.amount !== null
        ? lot.size === null
          ? formatStock(lot.amount, product)
          : formatPurchase(lot.amount / lot.size, lot.size, product)
        : purchase.quantity;
    return (
      <li key={item.id} className="put-away">
        <div className="row">
          <button
            type="button"
            role="checkbox"
            aria-checked={keep}
            className={keep ? "toggle ticked" : "toggle"}
            onClick={() => change(item, { keep: !keep })}
          >
            <span className="box">{keep && <Icon path={icons.check} />}</span>
            <span className="label">
              <span className="product">{item.name}</span>
            </span>
            <span className="amount">{amount}</span>
          </button>
          {product && (
            <button
              type="button"
              className="icon"
              aria-label={`Hoeveelheid van ${item.name} aanpassen`}
              onClick={() => setEditing(item.id)}
            >
              <Icon path={icons.edit} />
            </button>
          )}
        </div>
        {keep && (
          <div className="extra">
            {unknown && (
              <button type="button" className="secondary" onClick={() => setEditing(item.id)}>
                Hoeveel is het?
              </button>
            )}
            <div className="chips" role="group" aria-label={`Plek van ${item.name}`}>
              <PlaceChips value={place} onChange={(value) => change(item, { place: value })} />
            </div>
            <label className="date">
              Houdbaar tot
              <input
                type="date"
                value={best_before}
                onChange={(event) => change(item, { best_before: event.target.value })}
              />
            </label>
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="page">
      <Header title="Boodschappen opruimen" withBack>
        <button
          type="button"
          className="primary"
          disabled={busy || items.length === 0}
          onClick={() => void save()}
        >
          Klaar
        </button>
      </Header>
      <main>
        {problem && (
          <p className="notice warning" role="alert">
            {problem}
          </p>
        )}
        {items.length === 0 ? (
          <p className="empty">Er ligt niets in de kar.</p>
        ) : (
          <p className="hint">
            Wat aangevinkt is, komt in de voorraad. De rest gaat alleen van de lijst af.
          </p>
        )}
        {items.length > 0 && <ul>{items.map(row)}</ul>}
        <button
          type="button"
          className="text spaced"
          onClick={() => navigate({ page: "scan", mode: "in" })}
        >
          Liever scannen
        </button>
      </main>
    </div>
  );
}
