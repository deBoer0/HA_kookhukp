import { type FormEvent, useRef, useState } from "react";
import {
  addPurchases,
  type BaseUnit,
  baseUnitFor,
  formatSize,
  parseLine,
  parsePurchase,
  parseSize,
  type Purchase,
  type Sized,
} from "./amounts";
import { suggest, Suggestions } from "./fields";
import { findProduct, type Item, type Lot, newId, type Product, sameName } from "./model";
import { usualSize } from "./needs";
import { Icon, icons } from "./shell";
import { toLot } from "./lots";
import type { Sync } from "./sync";

interface SizesProps {
  product: Sized;
  value: number | null;
  onChange: (size: number | null) => void;
}

/** Choose how much is in one pack, or type a size that is not there yet. */
function Sizes({ product, value, onChange }: SizesProps) {
  const [typed, setTyped] = useState<string | null>(null);
  const size = typed === null ? null : parseSize(typed, product.unit);
  const known = product.units.map((unit) => unit.amount);
  const all = [...new Set(value === null ? known : [...known, value])].sort((a, b) => a - b);
  const nameOf = (amount: number) => product.units.find((unit) => unit.amount === amount)?.name;

  const addTyped = () => {
    if (size !== null) {
      onChange(size);
      setTyped(null);
    }
  };

  return (
    <div className="chips" role="group" aria-label="Maat">
      {all.map((amount) => (
        <button
          key={amount}
          type="button"
          className="chip"
          aria-pressed={amount === value}
          onClick={() => onChange(amount === value ? null : amount)}
        >
          {[nameOf(amount), formatSize(amount, product.unit)].filter(Boolean).join(" ")}
        </button>
      ))}
      {typed === null ? (
        <button type="button" className="chip" onClick={() => setTyped("")}>
          Andere maat
        </button>
      ) : (
        <span className="new-size">
          <input
            aria-label="Nieuwe maat"
            placeholder={{ g: "500 g", ml: "1,5 l", stuks: "10 stuks" }[product.unit]}
            value={typed}
            maxLength={20}
            autoFocus
            autoComplete="off"
            enterKeyHint="done"
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                // Do not send the form around this.
                event.preventDefault();
                addTyped();
              }
            }}
          />
          <button type="button" className="secondary" disabled={size === null} onClick={addTyped}>
            Kies
          </button>
        </span>
      )}
    </div>
  );
}

/** What was typed next to the name, and what that means for this product. */
function useQuantity(product: Product | undefined, initial?: Purchase) {
  const initialText = initial?.count != null ? String(initial.count) : (initial?.quantity ?? "");
  const [text, setText] = useState(initialText);
  // Undefined: not chosen, so the usual size.
  const [chosen, setChosen] = useState<number | null | undefined>(initial && initial.size);
  const size = product ? (chosen === undefined ? usualSize(product) : chosen) : null;
  const purchase =
    initial && text === initialText && size === initial.size
      ? initial
      : parsePurchase(text, size, product);
  return {
    text,
    setText,
    purchase,
    size,
    setSize: setChosen,
    reset: () => {
      setText("");
      setChosen(undefined);
    },
  };
}

function QuantityExtra({
  product,
  quantity,
}: {
  product: Product;
  quantity: ReturnType<typeof useQuantity>;
}) {
  const { purchase, size, setSize, text } = quantity;
  return (
    <>
      <Sizes product={product} value={size} onChange={setSize} />
      {text.trim() !== "" && purchase.size !== null && (
        <p className="hint">Wordt {purchase.quantity}</p>
      )}
    </>
  );
}

interface AddPurchaseProps {
  products: Product[];
  placeholder: string;
  /** Returns whether the fields can be emptied. */
  onAdd: (name: string, purchase: Purchase, product: Product | undefined) => boolean;
}

export function AddPurchase({ products, placeholder, onAdd }: AddPurchaseProps) {
  const [name, setName] = useState("");
  const product = findProduct(products, name);
  const quantity = useQuantity(product);
  const nameInput = useRef<HTMLInputElement>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() && onAdd(name.trim(), quantity.purchase, product)) {
      setName("");
      quantity.reset();
    }
    nameInput.current?.focus();
  };

  return (
    <form className="add" onSubmit={submit}>
      <div className="fields">
        <input
          ref={nameInput}
          className="name"
          aria-label="Product"
          placeholder={placeholder}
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
          value={quantity.text}
          maxLength={100}
          enterKeyHint="done"
          autoComplete="off"
          onChange={(event) => quantity.setText(event.target.value)}
        />
        <button type="submit" className="primary" aria-label="Toevoegen">
          <Icon path={icons.add} />
        </button>
      </div>
      {product ? (
        // Another product has other sizes.
        <QuantityExtra key={product.id} product={product} quantity={quantity} />
      ) : (
        <Suggestions
          products={suggest(products, name)}
          onPick={(picked) => {
            setName(picked.name);
            nameInput.current?.focus();
          }}
        />
      )}
    </form>
  );
}

interface EditPurchaseProps {
  products: Product[];
  name: string;
  purchase?: Purchase;
  /** When it is about one certain product. */
  fixedName?: boolean;
  onSave: (name: string, purchase: Purchase, product: Product | undefined) => void;
  onRemove?: () => void;
  onCancel: () => void;
}

export function EditPurchase(props: EditPurchaseProps) {
  const { products, purchase, fixedName, onSave, onRemove, onCancel } = props;
  const [name, setName] = useState(props.name);
  const product = findProduct(products, name);
  const quantity = useQuantity(product, purchase);
  return (
    <li className="editing">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim()) {
            onSave(name.trim(), quantity.purchase, product);
          }
        }}
      >
        <div className="fields">
          {fixedName ? (
            <span className="name fixed">{name}</span>
          ) : (
            <input
              className="name"
              aria-label="Naam wijzigen"
              value={name}
              maxLength={200}
              onChange={(event) => setName(event.target.value)}
            />
          )}
          <input
            className="quantity"
            aria-label="Hoeveelheid wijzigen"
            placeholder="Aantal"
            value={quantity.text}
            maxLength={100}
            autoComplete="off"
            onChange={(event) => quantity.setText(event.target.value)}
          />
        </div>
        {product && <QuantityExtra key={product.id} product={product} quantity={quantity} />}
        <div className="actions">
          {onRemove && (
            <button type="button" className="text danger" onClick={onRemove}>
              Verwijderen
            </button>
          )}
          <button type="button" className="text push" onClick={onCancel}>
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

export const findItem = (items: Item[], name: string, product: Product | undefined) =>
  items.find((item) => product && item.product_id === product.id) ??
  items.find((item) => sameName(item.name, name));

/** Put it on the list, on top of what is there already. */
export function addToList(sync: Sync, product: Product, extra: Purchase): void {
  const item = findItem(sync.getState().items, product.name, product);
  if (!item) {
    sync.change({ type: "add", id: newId(), name: product.name, product_id: product.id, ...extra });
    return;
  }
  if (item.checked) {
    // That one is in the cart and for something else, so start again.
    sync.change({ type: "check", id: item.id, checked: false });
  }
  const purchase = item.checked ? extra : addPurchases(item, extra, product.unit);
  sync.change({ type: "edit", id: item.id, product_id: product.id, ...pick(purchase) });
}

/** Guess in what a new product is counted: "2 x 1 l" is a liquid. */
function guessUnit(quantity: string): BaseUnit {
  const size = quantity.replace(/^\d+\s*[x×*]\s*/i, "");
  return baseUnitFor(parseLine(`${size} product`)?.unit ?? "");
}

/** Save the product if it is new. That is the only part that needs a connection. */
export async function ensureProduct(
  sync: Sync,
  name: string,
  purchase: Purchase,
  known: Product | undefined,
): Promise<{ product: Product; bought: Purchase }> {
  if (known) {
    return { product: known, bought: purchase };
  }
  const id = newId();
  const unit = guessUnit(purchase.quantity);
  await sync.request({
    type: "kookhulp/product/save",
    key: id,
    base_rev: 0,
    product: { name, unit, units: [], aliases: [], substitutes: [] },
    new_products: [],
  });
  const product = sync.getState().cookbook!.products.find((row) => row.id === id)!;
  return { product, bought: parsePurchase(purchase.quantity, null, product) };
}

/** What we put away of something on the list, which can have only a text. */
export function readQuantity(bought: Purchase, product: Product): Pick<Lot, "size" | "amount"> {
  if (bought.count !== null) {
    return toLot(bought, product);
  }
  // An amount that a recipe asked for, such as 330 g, is not a size that is sold.
  const { count, size } = parsePurchase(bought.quantity, null, product);
  const amount = product.counted && count !== null && size !== null ? count * size : null;
  return { size: null, amount };
}

/** Only the purchase, also of something that has more fields. */
export const pick = ({ quantity, count, size }: Purchase): Purchase => ({ quantity, count, size });
