import { useState } from "react";
import {
  type BaseUnit,
  baseUnitFor,
  formatExact,
  formatSize,
  parseSize,
  unitName,
} from "./amounts";
import { Field, Names, SaveButton, suggest } from "./fields";
import {
  type CookbookRequest,
  type CookbookRows,
  findProduct,
  newId,
  type NewProduct,
  type Product,
} from "./model";
import { LinkRow, requestProblem } from "./Recipes";
import { contentOf } from "./scan";
import { Header, Icon, icons, NoData, useShell } from "./shell";
import { NO_SHOP } from "./groups";

const BASE_UNITS: [BaseUnit, string][] = [
  ["g", "Gram"],
  ["ml", "Milliliter"],
  ["stuks", "Stuks"],
];

export function Products() {
  const { state, navigate } = useShell();
  const [search, setSearch] = useState("");
  const products = state.cookbook?.products;
  const names = new Map(products?.map((product) => [product.id, product.name]));
  const typed = search.trim().toLocaleLowerCase("nl");
  const found = products?.filter((product) =>
    [product.name, ...product.aliases].some((name) => name.toLocaleLowerCase("nl").includes(typed)),
  );

  return (
    <>
      <Header title="Producten" withBack />
      <main>
        {!products && <NoData />}
        {products && found && (
          <>
            <div className="bar">
              <button
                type="button"
                className="primary grow"
                onClick={() => navigate({ page: "edit-product" })}
              >
                Nieuw product
              </button>
            </div>
            {products.length === 0 ? (
              <p className="empty">
                Er zijn nog geen producten. Ze komen er vanzelf bij als je een recept maakt.
              </p>
            ) : (
              <input
                type="search"
                className="search"
                aria-label="Zoeken in producten"
                placeholder="Zoek een product"
                value={search}
                enterKeyHint="search"
                onChange={(event) => setSearch(event.target.value)}
              />
            )}
            {products.length > 0 && found.length === 0 && (
              <p className="empty">Geen product gevonden voor “{search.trim()}”.</p>
            )}
            {found.length > 0 && (
              <ul aria-label="Producten">
                {found.map((product) => {
                  const others = product.substitutes.flatMap((id) => names.get(id) ?? []);
                  return (
                    <LinkRow
                      key={product.id}
                      title={product.name}
                      details={[
                        product.always_there && "altijd in huis",
                        product.aliases.length > 0 && `ook: ${product.aliases.join(", ")}`,
                        others.length > 0 && `te vervangen door ${others.join(", ")}`,
                      ]}
                      onClick={() => navigate({ page: "edit-product", id: product.id })}
                    />
                  );
                })}
              </ul>
            )}
          </>
        )}
      </main>
    </>
  );
}

export function EditProduct({ id }: { id?: string }) {
  const { state } = useShell();
  const product = state.cookbook?.products.find((row) => row.id === id);
  if (!state.cookbook || (id && !product)) {
    return (
      <>
        <Header title="Product" withBack />
        <main>
          {state.cookbook ? <p className="empty">Dit product is verwijderd.</p> : <NoData />}
        </main>
      </>
    );
  }
  return <ProductForm product={product} cookbook={state.cookbook} />;
}

interface OwnUnit {
  key: string;
  name: string;
  amount: string;
}

interface Form {
  id: string;
  base_rev: number;
  name: string;
  unit: BaseUnit;
  units: OwnUnit[];
  aliases: string[];
  /** Names; the products are looked up when saving. */
  substitutes: string[];
  teaspoon: string;
  always_there: boolean;
  counted: boolean;
  reorder: Product["reorder"];
  minimum: string;
  thaw: string;
  openedDays: string;
  shop: string;
}

function toRequest(form: Form, cookbook: CookbookRows): CookbookRequest | string {
  if (!form.name.trim()) {
    return "Geef het product een naam.";
  }
  const others = cookbook.products.filter((product) => product.id !== form.id);
  for (const name of [form.name, ...form.aliases]) {
    const other = findProduct(others, name);
    if (other) {
      return `“${name.trim()}” hoort al bij het product ${other.name}. Een naam kan maar bij één product horen.`;
    }
  }
  const units: Product["units"] = [];
  for (const unit of form.units) {
    const amount = parseSize(unit.amount, form.unit);
    if (!unit.name.trim() && !unit.amount.trim()) {
      continue;
    }
    if (amount === null) {
      const example = { g: "350 g of 1,5 kg", ml: "750 ml of 1,5 l", stuks: "10 stuks" }[form.unit];
      return `Vul bij elke maat in hoeveel erin zit, zoals ${example}. Klopt dat niet, kies dan iets anders bij “Tellen in”.`;
    }
    units.push({ name: unit.name.trim() && unitName(unit.name), amount });
  }
  const minimum = form.minimum.trim() ? parseSize(form.minimum, form.unit) : null;
  if (!form.always_there && form.reorder === "minimum" && form.counted && minimum === null) {
    return "Vul in hoeveel er minstens in huis moet zijn.";
  }
  const thaw = form.thaw.trim() ? Number(form.thaw.replace(",", ".")) : null;
  if (thaw !== null && !(thaw >= 0 && thaw <= 240)) {
    return "Vul de ontdooitijd in als een aantal uren, zoals 24.";
  }
  const openedDays = form.openedDays.trim() ? Number(form.openedDays) : null;
  if (
    openedDays !== null &&
    !(Number.isInteger(openedDays) && openedDays >= 0 && openedDays <= 365)
  ) {
    return "Vul bij “Dagen goed na openen” een heel aantal dagen in, zoals 3.";
  }
  const teaspoon = form.teaspoon.trim() ? Number(form.teaspoon.replace(",", ".")) : null;
  if (form.unit === "g" && teaspoon !== null && !(teaspoon >= 0.1 && teaspoon <= 50)) {
    return "Vul het gewicht van een theelepel in als een aantal gram, zoals 2,5.";
  }
  const newProducts: NewProduct[] = [];
  const substitutes = form.substitutes.map((name) => {
    const known = findProduct(others, name);
    if (known) {
      return known.id;
    }
    const added = { id: newId(), name, unit: form.unit };
    newProducts.push(added);
    return added.id;
  });
  return {
    type: "kookhulp/product/save",
    key: form.id,
    base_rev: form.base_rev,
    product: {
      name: form.name.trim(),
      unit: form.unit,
      units,
      aliases: form.aliases,
      substitutes,
      teaspoon: form.unit === "g" ? teaspoon : null,
      always_there: form.always_there,
      counted: form.counted,
      // Of what is not counted we only know that it is gone.
      reorder: form.always_there
        ? "never"
        : form.counted || form.reorder === "never"
          ? form.reorder
          : "empty",
      minimum,
      thaw_hours: thaw,
      opened_days: openedDays,
      shop_id: form.shop || null,
    },
    new_products: newProducts,
  };
}

/** To take away one that was linked to the wrong product. This also works offline. */
function ProductBarcodes({ product }: { product: Product }) {
  const { state, sync, showToast } = useShell();
  const barcodes = state.cookbook!.barcodes.filter((row) => row.product_id === product.id);
  if (barcodes.length === 0) {
    return null;
  }
  return (
    <>
      <h3>Barcodes</h3>
      <div className="chips">
        {barcodes.map(({ id, size, variety }) => (
          <span key={id} className="chip chosen">
            {[variety, contentOf(size, product), id].filter(Boolean).join(" · ")}
            <button
              type="button"
              aria-label={`Barcode ${id} weghalen`}
              onClick={() => {
                sync.change({ type: "barcode", id, product_id: null, size: null, variety: null });
                showToast({
                  text: "Barcode weggehaald.",
                  undo: () =>
                    sync.change({ type: "barcode", id, product_id: product.id, size, variety }),
                });
              }}
            >
              <Icon path={icons.close} />
            </button>
          </span>
        ))}
      </div>
    </>
  );
}

function ProductForm({ product, cookbook }: { product?: Product; cookbook: CookbookRows }) {
  const { state, sync, showToast, back } = useShell();
  const [form, setForm] = useState<Form>(() => ({
    id: product?.id ?? newId(),
    base_rev: product?.rev ?? 0,
    name: product?.name ?? "",
    unit: product?.unit ?? "stuks",
    units: (product?.units ?? []).map((unit) => ({
      key: newId(),
      name: unit.name,
      amount: formatSize(unit.amount, product!.unit),
    })),
    aliases: product?.aliases ?? [],
    substitutes: (product?.substitutes ?? []).flatMap(
      (id) => cookbook.products.find((other) => other.id === id)?.name ?? [],
    ),
    teaspoon: product?.teaspoon == null ? "" : formatExact(product.teaspoon),
    always_there: product?.always_there ?? false,
    counted: product?.counted ?? true,
    reorder: product?.reorder ?? "never",
    minimum: product?.minimum ? formatSize(product.minimum, product.unit) : "",
    shop: product?.shop_id ?? "",
    openedDays: product?.opened_days == null ? "" : String(product.opened_days),
    thaw: product?.thaw_hours == null ? "" : formatExact(product.thaw_hours),
  }));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const change = (values: Partial<Form>) => {
    setForm((current) => ({ ...current, ...values }));
    setProblem(null);
  };
  const setUnit = (key: string, values: Partial<OwnUnit>) =>
    change({
      units: form.units.map((unit) => (unit.key === key ? { ...unit, ...values } : unit)),
    });

  const send = async (request: CookbookRequest): Promise<boolean> => {
    setBusy(true);
    try {
      await sync.request(request);
      return true;
    } catch (err) {
      const { code } = err as { code: string };
      setProblem(
        code === "conflict"
          ? "Dit product is intussen door iemand anders gewijzigd. Ga terug en open het opnieuw."
          : code === "name_taken"
            ? "Een van deze namen hoort al bij een ander product."
            : code === "in_use"
              ? "Dit product zit nog in een recept, de planning of de voorraad en kan daarom niet weg."
              : code === "unit_in_use"
                ? "Er is nog voorraad van dit product, dus “Tellen in” kan nu niet anders."
                : requestProblem(code),
      );
      setBusy(false);
      return false;
    }
  };

  const save = async () => {
    const request = toRequest(form, cookbook);
    if (typeof request === "string") {
      setProblem(request);
    } else if (await send(request)) {
      back();
    }
  };

  const remove = async (removed: Product) => {
    const type = "kookhulp/product/set_removed";
    if (await send({ type, key: removed.id, removed: true })) {
      back();
      showToast({
        text: `${removed.name} verwijderd.`,
        undo: () => {
          sync
            .request({ type, key: removed.id, removed: false })
            .catch((err: { code: string }) => showToast({ text: requestProblem(err.code) }));
        },
      });
    }
  };

  const usedIn = cookbook.recipes.filter((recipe) =>
    recipe.ingredients.some((line) => line.product_id === form.id),
  );
  const similar = product ? [] : suggest(cookbook.products, form.name);

  return (
    <div className="page">
      <Header title={product ? "Product wijzigen" : "Nieuw product"} withBack>
        <SaveButton busy={busy} onClick={() => void save()} />
      </Header>
      <main>
        {problem && (
          <p className="notice warning" role="alert">
            {problem}
          </p>
        )}
        {state.status !== "online" && !problem && (
          <p className="notice">Zonder verbinding kun je dit bekijken, maar niet opslaan.</p>
        )}

        <Field label="Naam">
          {(id) => (
            <input
              id={id}
              value={form.name}
              maxLength={200}
              autoComplete="off"
              onChange={(event) => change({ name: event.target.value })}
            />
          )}
        </Field>
        {similar.length > 0 && (
          <p className="hint">Bestaat al: {similar.map((other) => other.name).join(", ")}</p>
        )}

        <Field label="Andere namen" hint="Voor hetzelfde product, zoals uien bij ui.">
          {(id) => (
            <Names
              id={id}
              names={form.aliases}
              placeholder="Andere naam"
              without={[form.name]}
              onChange={(aliases) => change({ aliases })}
            />
          )}
        </Field>

        <Field
          label="Mag je vervangen door"
          hint="Heb je dit niet in huis, dan kun je een recept ook hiermee maken."
        >
          {(id) => (
            <Names
              id={id}
              names={form.substitutes}
              placeholder="Bijvoorbeeld rode ui"
              products={cookbook.products.filter((other) => other.id !== form.id)}
              without={[form.name]}
              onChange={(substitutes) => change({ substitutes })}
            />
          )}
        </Field>

        <Field label="Winkel" hint="Daar staat het op de boodschappenlijst.">
          {(id) => (
            <select
              id={id}
              // It can be a shop that was removed.
              value={cookbook.shops.some((shop) => shop.id === form.shop) ? form.shop : ""}
              onChange={(event) => change({ shop: event.target.value })}
            >
              <option value="">{NO_SHOP}</option>
              {cookbook.shops.map((shop) => (
                <option key={shop.id} value={shop.id}>
                  {shop.name}
                </option>
              ))}
            </select>
          )}
        </Field>

        <Field label="Tellen in">
          {(id) => (
            <select
              id={id}
              value={form.unit}
              onChange={(event) => change({ unit: event.target.value as BaseUnit })}
            >
              {BASE_UNITS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          )}
        </Field>

        {form.unit === "g" && (
          <Field
            label="Gram per theelepel"
            hint="Voor recepten met tl en el. Een eetlepel telt als drie theelepels. Laat je dit leeg, dan maakt de app een schatting."
          >
            {(id) => (
              <input
                id={id}
                inputMode="decimal"
                placeholder="Schatting"
                value={form.teaspoon}
                maxLength={5}
                autoComplete="off"
                onChange={(event) => change({ teaspoon: event.target.value })}
              />
            )}
          </Field>
        )}

        <h3>Maten</h3>
        <p className="hint">
          In welke maten koop je het? Een naam is alleen nodig als een recept die gebruikt, zoals 1
          blik.
        </p>
        {form.unit === "stuks" && (
          <p className="hint">
            Zit er meer in een verpakking, vul dan in hoeveel. Geef je bij knoflook een maat van 8
            stuks de naam bol, dan toont de app bollen en tenen.
          </p>
        )}
        {form.units.map((unit) => (
          <div key={unit.key} className="fields unit">
            <input
              className="name"
              aria-label="Inhoud"
              placeholder={{ g: "350 g", ml: "1,5 l", stuks: "10 stuks" }[form.unit]}
              value={unit.amount}
              maxLength={20}
              autoComplete="off"
              onChange={(event) => setUnit(unit.key, { amount: event.target.value })}
              onBlur={() => {
                // The first size of a new product tells in what it is counted.
                const unitTyped = baseUnitFor(/[a-z]+$/i.exec(unit.amount.trim())?.[0] ?? "");
                if (!product && form.units.length === 1 && unitTyped !== "stuks") {
                  change({ unit: unitTyped });
                }
              }}
            />
            <input
              className="name"
              aria-label="Naam van de maat"
              placeholder="Naam (mag leeg)"
              value={unit.name}
              maxLength={30}
              autoComplete="off"
              onChange={(event) => setUnit(unit.key, { name: event.target.value })}
            />
            <button
              type="button"
              className="icon"
              aria-label="Maat weghalen"
              onClick={() =>
                change({ units: form.units.filter((other) => other.key !== unit.key) })
              }
            >
              <Icon path={icons.close} />
            </button>
          </div>
        ))}
        <button
          type="button"
          className="text"
          onClick={() => change({ units: [...form.units, { key: newId(), name: "", amount: "" }] })}
        >
          Maat toevoegen
        </button>

        <h3>Voorraad</h3>
        <label className="check">
          <input
            type="checkbox"
            checked={form.always_there}
            onChange={(event) => change({ always_there: event.target.checked })}
          />
          Altijd in huis
        </label>
        <p className="hint">
          Zoals water uit de kraan. “Lijst maken” slaat het over en het ontbreekt nooit.
        </p>
        {!form.always_there && (
          <>
            <label className="check">
              <input
                type="checkbox"
                checked={form.counted}
                onChange={(event) => change({ counted: event.target.checked })}
              />
              Bijhouden hoeveel er is
            </label>
            {!form.counted && (
              <p className="hint">
                Je ziet dan alleen of het in huis is, handig voor zout en kruiden.
              </p>
            )}
            <Field label="Vanzelf op de boodschappenlijst">
              {(id) => (
                <select
                  id={id}
                  value={form.counted || form.reorder === "never" ? form.reorder : "empty"}
                  onChange={(event) => change({ reorder: event.target.value as Form["reorder"] })}
                >
                  <option value="never">Nee, alleen voor een recept</option>
                  {form.counted && (
                    <option value="opened">Als de laatste verpakking opengaat</option>
                  )}
                  {form.counted && <option value="minimum">Onder een minimum</option>}
                  <option value="empty">Als het op is</option>
                </select>
              )}
            </Field>
            {form.counted && form.reorder === "minimum" && (
              <Field label="Minstens in huis">
                {(id) => (
                  <input
                    id={id}
                    placeholder={{ g: "500 g", ml: "1 l", stuks: "4" }[form.unit]}
                    value={form.minimum}
                    maxLength={20}
                    autoComplete="off"
                    onChange={(event) => change({ minimum: event.target.value })}
                  />
                )}
              </Field>
            )}
            <Field
              label="Dagen goed na openen"
              hint="Bij Voorraad zie je dan wanneer het op moet. Vul 0 in als dat niet uitmaakt."
            >
              {(id) => (
                <input
                  id={id}
                  inputMode="numeric"
                  placeholder="Bijvoorbeeld 3"
                  value={form.openedDays}
                  maxLength={3}
                  autoComplete="off"
                  onChange={(event) => change({ openedDays: event.target.value })}
                />
              )}
            </Field>
            <Field
              label="Uren ontdooien in de koelkast"
              hint="Alleen voor wat je invriest. Vul 0 in als het bevroren de pan in mag."
            >
              {(id) => (
                <input
                  id={id}
                  inputMode="decimal"
                  placeholder="Bijvoorbeeld 24"
                  value={form.thaw}
                  maxLength={5}
                  autoComplete="off"
                  onChange={(event) => change({ thaw: event.target.value })}
                />
              )}
            </Field>
          </>
        )}

        {product && <ProductBarcodes product={product} />}

        {usedIn.length > 0 && (
          <p className="hint spaced">Zit in: {usedIn.map((recipe) => recipe.name).join(", ")}</p>
        )}
        {product && usedIn.length === 0 && (
          <p className="spaced">
            <button
              type="button"
              className="text danger"
              disabled={busy || state.status !== "online"}
              onClick={() => void remove(product)}
            >
              Product verwijderen
            </button>
          </p>
        )}
      </main>
    </div>
  );
}
