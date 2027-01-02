import { useState } from "react";
import { formatSize, parseSize, purchase } from "./amounts";
import { Field } from "./fields";
import { isLow } from "./lots";
import type { Product, ProductFields } from "./model";
import { usualSize } from "./needs";
import { addToList, findItem } from "./purchase";
import { requestProblem } from "./Recipes";
import { useShell } from "./shell";

type Reorder = Product["reorder"];

/** What can be chosen. Of what is not counted we only know that it is gone. */
export const reorderChoices = (counted: boolean): [Reorder, string][] => [
  ["never", "Nee, alleen voor een recept"],
  ...(counted
    ? ([
        ["one", "Als er nog één verpakking over is"],
        ["opened", "Als de laatste verpakking opengaat"],
        ["minimum", "Onder een minimum"],
      ] as [Reorder, string][])
    : []),
  ["empty", "Als het op is"],
];

/** What the stock does with a product. Every change is saved right away. */
export function StockRules({ product }: { product: Product }) {
  const { state, sync, navigate } = useShell();
  // A minimum is only saved together with how much that is.
  const [asksMinimum, setAsksMinimum] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const lots = state.cookbook!.stock.filter((lot) => lot.product_id === product.id);
  const item = findItem(state.items, product.name, product);
  const listed = item && !item.checked;
  const disabled = busy || state.status !== "online";
  const saved = product.counted || product.reorder === "never" ? product.reorder : "empty";
  const reorder = asksMinimum ? "minimum" : saved;

  const save = async (fields: Partial<ProductFields>) => {
    const { name, unit, units, aliases, substitutes } = product;
    setBusy(true);
    setProblem(null);
    try {
      await sync.request({
        type: "kookhulp/product/save",
        key: product.id,
        base_rev: product.rev,
        product: { name, unit, units, aliases, substitutes, ...fields },
        new_products: [],
      });
      setAsksMinimum(false);
    } catch (err) {
      const { code } = err as { code: string };
      setProblem(
        code === "conflict"
          ? "Dit product is net door iemand anders gewijzigd. Probeer het nog eens."
          : requestProblem(code),
      );
    }
    setBusy(false);
  };

  return (
    <section className="lot" aria-label="Instellingen voor de voorraad">
      {problem && (
        <p className="notice warning" role="alert">
          {problem}
        </p>
      )}
      {product.always_there ? (
        <p className="hint">Dit is altijd in huis en komt niet vanzelf op de lijst.</p>
      ) : (
        <>
          <Field label="Vanzelf op de boodschappenlijst">
            {(id) => (
              <select
                id={id}
                value={reorder}
                disabled={disabled}
                onChange={(event) => {
                  const chosen = event.target.value as Reorder;
                  if (chosen === "minimum" && !product.minimum) {
                    setAsksMinimum(true);
                  } else {
                    setAsksMinimum(false);
                    void save({ reorder: chosen });
                  }
                }}
              >
                {reorderChoices(product.counted).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {reorder === "minimum" && (
            <Typed
              key={`minimum ${product.minimum}`}
              label="Minstens in huis"
              placeholder={{ g: "500 g", ml: "1 l", stuks: "4" }[product.unit]}
              value={product.minimum ? formatSize(product.minimum, product.unit) : ""}
              disabled={disabled}
              onDone={(text) => {
                const minimum = parseSize(text, product.unit);
                if (minimum === null) {
                  setProblem("Vul in hoeveel er minstens in huis moet zijn.");
                } else {
                  void save({ reorder: "minimum", minimum });
                }
              }}
            />
          )}
          {lots.length > 0 && isLow(product, lots) && !listed && (
            // The list only gets it by itself at the next change of the stock.
            <div className="notice">
              <p>Het is nu al zover, en het staat nog niet op de lijst.</p>
              <button
                type="button"
                className="secondary"
                onClick={() => addToList(sync, product, purchase(1, usualSize(product), product))}
              >
                Op de lijst
              </button>
            </div>
          )}
          <Typed
            key={`opened ${product.opened_days}`}
            label="Dagen goed na openen"
            placeholder="Bijvoorbeeld 3"
            numeric
            value={product.opened_days === null ? "" : String(product.opened_days)}
            disabled={disabled}
            onDone={(text) => {
              const days = text ? Number(text) : null;
              if (days !== null && !(Number.isInteger(days) && days >= 0 && days <= 365)) {
                setProblem("Vul een heel aantal dagen in, zoals 3.");
              } else {
                void save({ opened_days: days });
              }
            }}
          />
        </>
      )}
      {state.status !== "online" && <p className="hint">Wijzigen kan alleen met verbinding.</p>}
      <button
        type="button"
        className="text"
        onClick={() => navigate({ page: "edit-product", id: product.id })}
      >
        Alle instellingen
      </button>
    </section>
  );
}

interface TypedProps {
  label: string;
  placeholder: string;
  value: string;
  numeric?: boolean;
  disabled: boolean;
  onDone: (text: string) => void;
}

/** A field that is saved when someone is done with it. */
function Typed({ label, placeholder, value, numeric, disabled, onDone }: TypedProps) {
  const [text, setText] = useState(value);
  return (
    <Field label={label}>
      {(id) => (
        <input
          id={id}
          inputMode={numeric ? "numeric" : undefined}
          placeholder={placeholder}
          value={text}
          maxLength={20}
          autoComplete="off"
          enterKeyHint="done"
          disabled={disabled}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
          onBlur={() => {
            if (text.trim() !== value) {
              onDone(text.trim());
            }
          }}
        />
      )}
    </Field>
  );
}
