import { type ReactNode, useId, useState } from "react";
import { findProduct, type Product, sameName } from "./model";
import { Icon, icons } from "./shell";

interface FieldProps {
  label: string;
  hint?: string;
  children: (id: string) => ReactNode;
}

export function Field({ label, hint, children }: FieldProps) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {hint && <p className="hint">{hint}</p>}
      {children(id)}
    </div>
  );
}

/** Products, or recipes, of which a name contains what was typed, best matches first. */
export function suggest<T extends { name: string; aliases?: string[] }>(
  products: T[],
  text: string,
  without: string[] = [],
): T[] {
  const typed = text.trim().toLocaleLowerCase("nl");
  if (typed.length < 2) {
    return [];
  }
  const rank = (product: T) =>
    Math.min(
      ...[product.name, ...(product.aliases ?? [])].map((name) => {
        const position = name.toLocaleLowerCase("nl").indexOf(typed);
        return position < 0 ? Infinity : position === 0 ? 0 : 1;
      }),
    );
  return products
    .filter((product) => !without.some((name) => sameName(name, product.name)))
    .map((product) => ({ product, rank: rank(product) }))
    .filter((match) => match.rank < Infinity)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 4)
    .map((match) => match.product);
}

interface SuggestionsProps {
  products: Product[];
  onPick: (product: Product) => void;
}

export function Suggestions({ products, onPick }: SuggestionsProps) {
  if (products.length === 0) {
    return null;
  }
  return (
    <div className="chips" role="group" aria-label="Bekende producten">
      {products.map((product) => (
        <button
          key={product.id}
          type="button"
          className="chip"
          // Keep the keyboard open and the typed text untouched until the click.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onPick(product)}
        >
          {product.name}
        </button>
      ))}
    </div>
  );
}

interface NamesProps {
  id: string;
  names: string[];
  placeholder: string;
  /** Only when the names are those of products. */
  products?: Product[];
  without?: string[];
  onChange: (names: string[]) => void;
}

/** A list of names that can be added and removed one by one. */
export function Names({ id, names, placeholder, products, without = [], onChange }: NamesProps) {
  const [text, setText] = useState("");

  const add = (typed: string) => {
    const name = ((products && findProduct(products, typed)?.name) ?? typed).trim();
    if (name && ![...names, ...without].some((other) => sameName(other, name))) {
      onChange([...names, name]);
    }
    setText("");
  };

  return (
    <>
      {names.length > 0 && (
        <div className="chips">
          {names.map((name) => (
            <span key={name} className="chip chosen">
              {name}
              <button
                type="button"
                aria-label={`${name} weghalen`}
                onClick={() => onChange(names.filter((other) => other !== name))}
              >
                <Icon path={icons.close} />
              </button>
            </span>
          ))}
        </div>
      )}
      <form
        className="fields"
        onSubmit={(event) => {
          event.preventDefault();
          add(text);
        }}
      >
        <input
          id={id}
          className="name"
          placeholder={placeholder}
          value={text}
          maxLength={200}
          enterKeyHint="done"
          autoComplete="off"
          onChange={(event) => setText(event.target.value)}
          // So nothing gets lost when going straight to the save button.
          onBlur={() => add(text)}
        />
        <button
          type="submit"
          className="secondary"
          aria-label="Naam toevoegen"
          onMouseDown={(event) => event.preventDefault()}
        >
          <Icon path={icons.add} />
        </button>
      </form>
      {products && (
        <Suggestions
          products={suggest(products, text, [...names, ...without])}
          onPick={(product) => add(product.name)}
        />
      )}
    </>
  );
}

interface SaveButtonProps {
  busy: boolean;
  onClick: () => void;
}

export function SaveButton({ busy, onClick }: SaveButtonProps) {
  return (
    <button type="button" className="primary" disabled={busy} onClick={onClick}>
      {busy ? "Opslaan…" : "Opslaan"}
    </button>
  );
}
