import { useState } from "react";
import { type BaseUnit, baseUnitFor, parseLine, parsePurchase, type Purchase } from "./amounts";
import { newId, type Product, type Weekly } from "./model";
import { AddPurchase, EditPurchase, pick } from "./purchase";
import { requestProblem } from "./Recipes";
import { Header, Icon, icons, NoData, useShell } from "./shell";

/** Guess in what a new product is counted: "2 x 1 l" is a liquid. */
function guessUnit(quantity: string): BaseUnit {
  const size = quantity.replace(/^\d+\s*[x×*]\s*/i, "");
  return baseUnitFor(parseLine(`${size} product`)?.unit ?? "");
}

export function WeeklyProducts() {
  const { state, sync, showToast } = useShell();
  const [editing, setEditing] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { cookbook } = state;

  if (!cookbook) {
    return (
      <>
        <Header title="Elke week" withBack />
        <main>
          <NoData />
        </main>
      </>
    );
  }

  const rows = cookbook.weekly
    .flatMap((weekly) => {
      const product = cookbook.products.find((row) => row.id === weekly.product_id);
      return product ? [{ weekly, product }] : [];
    })
    .sort((a, b) => a.product.name.localeCompare(b.product.name, "nl"));

  const failed = (err: unknown) => setProblem(requestProblem((err as { code: string }).code));

  const add = (name: string, purchase: Purchase, known: Product | undefined): boolean => {
    if (known && rows.some(({ product }) => product.id === known.id)) {
      setProblem(`${known.name} staat er al tussen.`);
      return false;
    }
    if (state.status !== "online") {
      setProblem(requestProblem("offline"));
      return false;
    }
    setProblem(null);
    const save = async () => {
      const unit = known?.unit ?? guessUnit(purchase.quantity);
      const id = known?.id ?? newId();
      if (!known) {
        await sync.request({
          type: "kookhulp/product/save",
          key: id,
          base_rev: 0,
          product: { name, unit, units: [], aliases: [], substitutes: [] },
          new_products: [],
        });
      }
      const bought = known ? purchase : parsePurchase(purchase.quantity, null, { unit, units: [] });
      await sync.request({
        type: "kookhulp/weekly/save",
        key: newId(),
        base_rev: 0,
        weekly: { product_id: id, ...bought },
      });
    };
    save().catch(failed);
    return true;
  };

  const change = (weekly: Weekly, purchase: Purchase) => {
    setEditing(null);
    sync
      .request({
        type: "kookhulp/weekly/save",
        key: weekly.id,
        base_rev: weekly.rev,
        weekly: { product_id: weekly.product_id, ...purchase },
      })
      .catch(failed);
  };

  const remove = async (weekly: Weekly, name: string) => {
    const type = "kookhulp/weekly/set_removed";
    setEditing(null);
    try {
      await sync.request({ type, key: weekly.id, removed: true });
    } catch (err) {
      failed(err);
      return;
    }
    showToast({
      text: `${name} hoort niet meer bij elke week.`,
      undo: () => {
        sync.request({ type, key: weekly.id, removed: false }).catch(failed);
      },
    });
  };

  return (
    <>
      <Header title="Elke week" withBack />
      <main>
        {problem && (
          <p className="notice warning" role="alert">
            {problem}
          </p>
        )}
        <p className="hint">
          Wat jullie elke week kopen, zoals brood, melk en beleg. Bij “Lijst maken” staat het klaar.
        </p>
        <AddPurchase products={cookbook.products} placeholder="Bijvoorbeeld brood" onAdd={add} />
        {rows.length > 0 && (
          <ul aria-label="Elke week">
            {rows.map(({ weekly, product }) =>
              editing === weekly.id ? (
                <EditPurchase
                  key={weekly.id}
                  products={cookbook.products}
                  name={product.name}
                  fixedName
                  purchase={pick(weekly)}
                  onSave={(_, purchase) => change(weekly, purchase)}
                  onRemove={() => void remove(weekly, product.name)}
                  onCancel={() => setEditing(null)}
                />
              ) : (
                <li key={weekly.id}>
                  <button type="button" className="toggle" onClick={() => setEditing(weekly.id)}>
                    <span className="label">
                      <span className="product">{product.name}</span>
                    </span>
                    {weekly.quantity && <span className="amount">{weekly.quantity}</span>}
                    <span className="icon">
                      <Icon path={icons.edit} />
                    </span>
                  </button>
                </li>
              ),
            )}
          </ul>
        )}
      </main>
    </>
  );
}
