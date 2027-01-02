import { useEffect, useRef, useState } from "react";
import { formatStock } from "./amounts";
import { Field, suggest, Suggestions } from "./fields";
import { findProduct, type Product, sameName } from "./model";
import { ensureProduct } from "./purchase";
import { requestProblem } from "./Recipes";
import { contentOf, type Food, isOwnOfShop, lookUp, matchProducts, readContent, readVariety } from "./scan";
import { useShell } from "./shell";

interface Props {
  code: string;
  onDone: (product: Product, size: number | null, variety: string | null) => void;
  onCancel: () => void;
}

/** Ask once which product belongs to a barcode. */
export function LinkBarcode({ code, onDone, onCancel }: Props) {
  const { state, sync, phone } = useShell();
  const products = state.cookbook!.products;
  const ownOfShop = isOwnOfShop(code);
  const [name, setName] = useState("");
  const [content, setContent] = useState("");
  const [variety, setVariety] = useState("");
  const [food, setFood] = useState<Food | null>(null);
  const [looking, setLooking] = useState(!ownOfShop && state.status === "online");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  /** The field that someone is in. What we find must not get mixed with what they type. */
  const typingIn = useRef("");

  useEffect(() => {
    let active = true;
    if (looking) {
      lookUp(sync, phone, code)
        // It is only a help, so without an answer someone fills it in.
        .catch(() => null)
        .then((found) => {
          if (!active) {
            return;
          }
          setLooking(false);
          if (found) {
            setFood(found);
            const [match] = matchProducts(sync.getState().cookbook?.products ?? [], found);
            const fill = (field: string, value: string, set: typeof setName) => {
              if (typingIn.current !== field) {
                set((typed) => typed || value);
              }
            };
            fill("product", match?.name ?? found.name, setName);
            fill("content", found.content, setContent);
            fill("variety", found.name, setVariety);
          }
        });
    }
    return () => {
      active = false;
    };
    // Only for the code with which this form opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  const product = findProduct(products, name);
  const size = product && content.trim() ? readContent(content, product) : null;

  const pickProduct = (picked: Product) => {
    setName(picked.name);
    if (!content.trim()) {
      setContent(contentOf(picked.last_size, picked));
    }
  };

  const save = async () => {
    if (!name.trim()) {
      setProblem("Kies een product, of geef het een naam.");
      return;
    }
    if (!product && state.status !== "online") {
      setProblem("Een product dat nog niet bekend is, kun je alleen met verbinding toevoegen.");
      return;
    }
    setBusy(true);
    try {
      const typed = { quantity: content.trim(), count: null, size: null };
      const { product: saved } = await ensureProduct(sync, name.trim(), typed, product);
      const inPack = content.trim() ? readContent(content, saved) : null;
      const kind = readVariety(variety, saved);
      if (!ownOfShop) {
        sync.change({ type: "barcode", id: code, product_id: saved.id, size: inPack, variety: kind });
        if (food?.facts) {
          sync.change({ type: "barcode_facts", id: code, facts: food.facts });
        }
      }
      onDone(saved, inPack, kind);
    } catch (err) {
      setProblem(requestProblem((err as { code: string }).code));
      setBusy(false);
    }
  };

  const others = (
    product || !name.trim() || (food && name === food.name)
      ? matchProducts(products, food ?? { name: "", kinds: [] })
      : suggest(products, name)
  ).filter((other) => other !== product);

  return (
    <section className="lot" aria-label="Nieuwe barcode">
      <form
        onFocus={(event) => {
          typingIn.current = event.target.getAttribute("name") ?? "";
        }}
        onBlur={() => {
          typingIn.current = "";
        }}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="section-head">
          <h2>Welk product is dit?</h2>
        </div>
        <p className="hint" role="status">
          {looking
            ? "Opzoeken in Open Food Facts…"
            : food
              ? `Open Food Facts: ${[food.brand, food.name, food.content].filter(Boolean).join(", ")}${food.facts ? ". Voedingswaarde en allergenen gaan mee, als die er zijn" : ""}.`
              : ownOfShop
                ? "De winkel heeft deze barcode zelf gemaakt, vaak met de prijs of het gewicht erin. De app onthoudt hem daarom niet."
                : `Barcode ${code} is nieuw. Je vult dit één keer in.`}
        </p>
        {problem && (
          <p className="notice warning" role="alert">
            {problem}
          </p>
        )}
        <Field label="Product">
          {(id) => (
            <input
              id={id}
              name="product"
              placeholder="Bijvoorbeeld penne"
              value={name}
              maxLength={200}
              autoComplete="off"
              onChange={(event) => {
                setName(event.target.value);
                setProblem(null);
              }}
            />
          )}
        </Field>
        <Suggestions products={others} onPick={pickProduct} />
        {name.trim() && !product && !looking && (
          <p className="hint">Dit wordt een nieuw product. Een korte naam past het best bij recepten.</p>
        )}
        {/* For a new product the name can say it all. */}
        {name.trim() && (
          <Field
            label="Soort (mag leeg)"
            hint={`Welke ${name.trim()} het is, zie je dan bij Voorraad. Recepten maken geen verschil.`}
          >
            {(id) => (
              <input
                id={id}
                name="variety"
                placeholder="Bijvoorbeeld penne"
                value={sameName(variety, name) ? "" : variety}
                maxLength={200}
                autoComplete="off"
                onChange={(event) => setVariety(event.target.value)}
              />
            )}
          </Field>
        )}
        <Field label="Inhoud van één verpakking">
          {(id) => (
            <input
              id={id}
              name="content"
              placeholder="Bijvoorbeeld 500 g"
              value={content}
              maxLength={50}
              autoComplete="off"
              onChange={(event) => setContent(event.target.value)}
            />
          )}
        </Field>
        {product && (
          <p className="hint">
            {size !== null
              ? `Telt als ${formatStock(size, product)}.`
              : product.unit === "stuks"
                ? "Telt als 1 stuk."
                : "Zonder inhoud zoals 500 g weet de app niet hoeveel het is."}
          </p>
        )}
        <div className="actions">
          <button type="button" className="text push" onClick={onCancel}>
            Overslaan
          </button>
          <button type="submit" className="primary" disabled={busy}>
            {busy ? "Opslaan…" : "Opslaan"}
          </button>
        </div>
      </form>
    </section>
  );
}
