import { useState } from "react";
import { formatPacks, formatSize, formatStock, parseSize, type Purchase } from "./amounts";
import { addDays, shortDay, today } from "./dates";
import { Field } from "./fields";
import { byId, type CookbookRows, type Lot, newId, type Place, type Product } from "./model";
import { AddLeftover, formatServings } from "./Leftovers";
import { AddPurchase, EditPurchase, ensureProduct } from "./purchase";
import { requestProblem } from "./Recipes";
import { Header, Icon, icons, NoData, useShell } from "./shell";
import {
  describePacks,
  formatRounded,
  formatTotal,
  isLastOpened,
  packs,
  placeName,
  PLACES,
  toFoundLot,
  useBy,
  varietiesOf,
} from "./lots";
import { Pack } from "./Pack";
import { readVariety } from "./scan";
import { OpenedDays, ThawTime } from "./thaw";

type UseBy = NonNullable<ReturnType<typeof useBy>>;

/** From when on we point at the date. */
const isUrgent = (day: string) => day <= addDays(today(), 2);

function describeDay({ day, opened }: UseBy): string {
  const start = opened ? "aangebroken, " : "";
  if (day < today()) {
    return `${start}over datum sinds ${shortDay(day)}`;
  }
  const until = opened ? "goed tot" : "houdbaar tot";
  return `${start}${until} ${day === today() ? "vandaag" : shortDay(day)}`;
}

const byDay = (a: UseBy, b: UseBy) => a.day.localeCompare(b.day);

function DayText({ until }: { until: UseBy }) {
  return (
    <span className={isUrgent(until.day) ? "person urgent" : "person"}>{describeDay(until)}</span>
  );
}

/** What has to be used first, so that nothing has to be thrown away. */
function UseFirst({ cookbook }: { cookbook: CookbookRows }) {
  const { navigate } = useShell();
  const [all, setAll] = useState(false);
  const products = byId(cookbook.products);
  const dated = cookbook.stock
    .flatMap((lot) => {
      const product = lot.product_id ? products.get(lot.product_id) : undefined;
      const until = useBy(lot, product);
      return until ? [{ lot, product, until }] : [];
    })
    .sort((a, b) => byDay(a.until, b.until));
  const soon = dated.filter(({ until }) => until.day <= addDays(today(), 7));
  if (dated.length === 0) {
    return null;
  }
  return (
    <section aria-label="Eerst opmaken">
      <h2 className="spaced">Eerst opmaken</h2>
      {!all && soon.length === 0 && <p className="hint">Deze week hoeft er niets op.</p>}
      <ul>
        {(all ? dated : soon).map(({ lot, product, until }) => (
          <li key={lot.id}>
            <button
              type="button"
              className="toggle link"
              onClick={() =>
                navigate(
                  product
                    ? { page: "stock-product", id: product.id }
                    : { page: "leftover", id: lot.id },
                )
              }
            >
              <span className="label">
                <span className="product">
                  {product?.name ?? lot.name}
                  {lot.variety && ` (${lot.variety})`}
                </span>
                <DayText until={until} />
              </span>
              <span className="amount">
                {product ? formatTotal([lot], product) : formatServings(lot)}
              </span>
              <Icon path={icons.next} />
            </button>
          </li>
        ))}
      </ul>
      {dated.length > soon.length && (
        <button type="button" className="text" onClick={() => setAll(!all)}>
          {all ? "Alleen deze week" : `Alle datums (${dated.length})`}
        </button>
      )}
    </section>
  );
}

export function Stock() {
  const { state, sync, showToast, navigate } = useShell();
  const [adding, setAdding] = useState(false);
  const [addingLeftover, setAddingLeftover] = useState(false);
  const [search, setSearch] = useState("");
  const [place, setPlace] = useState<Place | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { cookbook } = state;

  const add = (name: string, purchase: Purchase, known: Product | undefined): boolean => {
    if (!known && state.status !== "online") {
      setProblem("Een product dat nog niet bekend is, kun je alleen met verbinding toevoegen.");
      return false;
    }
    setProblem(null);
    const save = async () => {
      const { product, bought } = await ensureProduct(sync, name, purchase, known);
      const where = place ?? product.last_place ?? "pantry";
      const id = newId();
      sync.change({
        type: "stock_add",
        id,
        product_id: product.id,
        place: where,
        ...toFoundLot(bought, product),
      });
      showToast({
        text: `${product.name} toegevoegd: ${placeName(where).toLowerCase()}.`,
        undo: () => sync.change({ type: "stock_remove", ids: [id] }),
      });
    };
    save().catch((err: { code: string }) => setProblem(requestProblem(err.code)));
    return true;
  };

  const typed = search.trim().toLocaleLowerCase("nl");
  const products = (cookbook?.products ?? []).filter((product) =>
    [product.name, ...product.aliases].some((name) => name.toLocaleLowerCase("nl").includes(typed)),
  );
  const groups = PLACES.filter(([value]) => !place || value === place)
    .map(([value, label]) => ({
      place: value,
      label,
      leftovers: (cookbook?.stock ?? []).filter(
        (lot) =>
          lot.product_id === null &&
          lot.place === value &&
          lot.name?.toLocaleLowerCase("nl").includes(typed),
      ),
      rows: products.flatMap((product) => {
        const lots = cookbook!.stock.filter(
          (lot) => lot.product_id === product.id && lot.place === value,
        );
        return lots.length ? [{ product, lots }] : [];
      }),
    }))
    .filter(({ rows, leftovers }) => rows.length + leftovers.length > 0);

  return (
    <>
      <Header title="Voorraad" />
      <main>
        {!cookbook && <NoData />}
        {cookbook && (
          <>
            {problem && (
              <p className="notice warning" role="alert">
                {problem}
              </p>
            )}
            <div className="chips" role="group" aria-label="Plek">
              <button
                type="button"
                className="chip"
                aria-pressed={place === null}
                onClick={() => setPlace(null)}
              >
                Alles
              </button>
              <PlaceChips value={place} onChange={setPlace} />
            </div>
            {adding ? (
              <AddPurchase
                products={cookbook.products}
                placeholder="Wat ligt er in huis?"
                onAdd={add}
              />
            ) : (
              <div className="bar">
                <input
                  type="search"
                  className="grow"
                  aria-label="Zoeken in de voorraad"
                  placeholder="Zoek in de voorraad"
                  value={search}
                  enterKeyHint="search"
                  onChange={(event) => setSearch(event.target.value)}
                />
                <button
                  type="button"
                  className="secondary"
                  aria-label="Scannen"
                  onClick={() => navigate({ page: "scan" })}
                >
                  <Icon path={icons.scan} />
                </button>
                <button
                  type="button"
                  className="primary"
                  onClick={() => {
                    setSearch("");
                    setAdding(true);
                  }}
                >
                  Toevoegen
                </button>
              </div>
            )}
            {adding && (
              <button type="button" className="text" onClick={() => setAdding(false)}>
                Klaar met toevoegen
              </button>
            )}
            {!adding &&
              (addingLeftover ? (
                <AddLeftover onDone={() => setAddingLeftover(false)} />
              ) : (
                <button type="button" className="text" onClick={() => setAddingLeftover(true)}>
                  Restje of kant-en-klaar noteren
                </button>
              ))}
            {!adding && !place && !typed && <UseFirst cookbook={cookbook} />}
            {groups.length === 0 && (
              <p className="empty">
                {cookbook.stock.length > 0
                  ? "Hier ligt niets dat je zoekt."
                  : "Er staat nog niets in de voorraad. Voeg toe wat er in huis is, of ruim je boodschappen op."}
              </p>
            )}
            {groups.map((group) => (
              <section key={group.place} aria-label={group.label}>
                <h2 className="spaced">{group.label}</h2>
                <ul>
                  {group.leftovers.map((lot) => (
                    <LeftoverRow key={lot.id} lot={lot} />
                  ))}
                  {group.rows.map(({ product, lots }) => (
                    <StockRow key={product.id} product={product} lots={lots} />
                  ))}
                </ul>
              </section>
            ))}
          </>
        )}
      </main>
    </>
  );
}

function LeftoverRow({ lot }: { lot: Lot }) {
  const { navigate } = useShell();
  const until = useBy(lot);
  return (
    <li>
      <button
        type="button"
        className="toggle link"
        onClick={() => navigate({ page: "leftover", id: lot.id })}
      >
        <span className="label">
          <span className="product">{lot.name}</span>
          {until && <DayText until={until} />}
        </span>
        <span className="amount">{formatServings(lot)}</span>
        <Icon path={icons.next} />
      </button>
    </li>
  );
}

function StockRow({ product, lots }: { product: Product; lots: Lot[] }) {
  const { navigate } = useShell();
  const until = lots.flatMap((lot) => useBy(lot, product) ?? []).sort(byDay)[0];
  const thawed = lots.flatMap((lot) => lot.thawed_on ?? []).sort()[0];
  const details = [varietiesOf(lots).join(", "), describePacks(lots), thawed && `ontdooid op ${shortDay(thawed)}`].filter(
    Boolean,
  );
  return (
    <li>
      <button
        type="button"
        className="toggle link"
        onClick={() => navigate({ page: "stock-product", id: product.id })}
      >
        <span className="label">
          <span className="product">{product.name}</span>
          {details.length > 0 && <span className="person">{details.join(" · ")}</span>}
          {until && <DayText until={until} />}
        </span>
        <span className="amount">{formatTotal(lots, product)}</span>
        <Icon path={icons.next} />
      </button>
    </li>
  );
}

interface PlaceChipsProps {
  value: Place | null;
  onChange: (place: Place) => void;
}

export function PlaceChips({ value, onChange }: PlaceChipsProps) {
  return PLACES.map(([place, label]) => (
    <button
      key={place}
      type="button"
      className="chip"
      aria-pressed={place === value}
      onClick={() => onChange(place)}
    >
      {label}
    </button>
  ));
}

const REORDER_TEXT = {
  never: "Komt alleen op de boodschappenlijst als een recept het nodig heeft.",
  opened: "Komt op de boodschappenlijst zodra de laatste verpakking opengaat.",
  minimum: "Komt op de boodschappenlijst onder het minimum.",
  empty: "Komt op de boodschappenlijst als het op is.",
};

export function StockProduct({ id }: { id: string }) {
  const { state } = useShell();
  const product = state.cookbook?.products.find((row) => row.id === id);
  return product ? (
    <ProductStock product={product} cookbook={state.cookbook!} />
  ) : (
    <>
      <Header title="Voorraad" withBack />
      <main>
        {state.cookbook ? <p className="empty">Dit product is verwijderd.</p> : <NoData />}
      </main>
    </>
  );
}

function ProductStock({ product, cookbook }: { product: Product; cookbook: CookbookRows }) {
  const { sync, navigate } = useShell();
  const [adding, setAdding] = useState(false);
  const lots = cookbook.stock.filter((lot) => lot.product_id === product.id);
  const barcodes = cookbook.barcodes.filter((row) => row.product_id === product.id);
  const minimum = product.reorder === "minimum" && product.minimum;
  return (
    <>
      <Header title={product.name} withBack>
        <button
          type="button"
          className="icon"
          aria-label="Product instellen"
          onClick={() => navigate({ page: "edit-product", id: product.id })}
        >
          <Icon path={icons.edit} />
        </button>
      </Header>
      <main>
        {lots.length === 0 && <p className="empty">Dit is op.</p>}
        {lots.length > 1 && <p className="hint">Samen {formatTotal(lots, product)} in huis.</p>}
        {isLastOpened(lots) && <p className="hint">De laatste verpakking is aangebroken.</p>}
        {product.thaw_hours === null && lots.some((lot) => lot.place === "freezer") && (
          <ThawTime product={product} />
        )}
        {product.opened_days === null &&
          lots.some((lot) => lot.opened && lot.place === "fridge") && (
            <OpenedDays product={product} />
          )}
        {lots.map((lot) => (
          <LotCard key={lot.id} lot={lot} product={product} />
        ))}
        {adding ? (
          <ul className="spaced">
            <EditPurchase
              products={cookbook.products}
              name={product.name}
              fixedName
              onSave={(_, purchase) => {
                sync.change({
                  type: "stock_add",
                  id: newId(),
                  product_id: product.id,
                  place: product.last_place ?? "pantry",
                  ...toFoundLot(purchase, product),
                });
                setAdding(false);
              }}
              onCancel={() => setAdding(false)}
            />
          </ul>
        ) : (
          <button type="button" className="secondary spaced" onClick={() => setAdding(true)}>
            Er is meer in huis
          </button>
        )}
        {barcodes.length > 0 && <h3>Voedingswaarde en allergenen</h3>}
        {barcodes.map((barcode) => (
          <Pack key={barcode.id} {...{ barcode, product }} />
        ))}
        <p className="hint spaced">
          {minimum
            ? `Komt op de boodschappenlijst onder ${formatStock(minimum, product)}.`
            : REORDER_TEXT[product.reorder]}
        </p>
        <button
          type="button"
          className="text"
          onClick={() => navigate({ page: "edit-product", id: product.id })}
        >
          Dit wijzigen
        </button>
      </main>
    </>
  );
}

const LEVELS: [string, number][] = [
  ["Vol", 1],
  ["¾", 3 / 4],
  ["½", 1 / 2],
  ["¼", 1 / 4],
  ["Op", 0],
];

/** Everything that can be changed about one lot. All of it also works offline. */
export function LotCard({ lot, product }: { lot: Lot; product: Product }) {
  const { sync, showToast } = useShell();
  const [filling, setFilling] = useState(false);
  const until = useBy(lot, product);
  const counted = packs(lot);
  const { size, amount } = lot;

  /** An unknown amount cannot change, so put it away again with an amount. */
  const fillIn = (found: Purchase) => {
    setFilling(false);
    const { opened, ...known } = toFoundLot(found, product);
    if (known.amount === null) {
      return;
    }
    // In this order it is never gone, which could put it on the shopping list.
    sync.change({
      type: "stock_add",
      id: newId(),
      product_id: product.id,
      place: lot.place,
      best_before: lot.best_before,
      opened,
      ...known,
    });
    sync.change({ type: "stock_remove", ids: [lot.id] });
  };

  const setAmount = (wanted: number, opened?: boolean) => {
    if (amount === null || (wanted === amount && (opened ?? lot.opened) === lot.opened)) {
      return;
    }
    const delta = wanted - amount;
    sync.change({ type: "stock_change", id: lot.id, amount: delta, opened });
    if (wanted <= 0) {
      showToast({
        text: `${product.name} is op.`,
        undo: () => sync.change({ type: "stock_change", id: lot.id, amount, opened: lot.opened }),
      });
    }
  };

  const closedAmount = counted && size !== null ? counted.closed * size : 0;
  // Without an open pack, choosing a level opens one.
  const base = lot.opened || size === null ? closedAmount : closedAmount - size;

  const title =
    size === null || !counted
      ? amount === null
        ? "In huis"
        : formatStock(amount, product)
      : [
          counted.closed > 0 && `${formatPacks(counted.closed, size, product)} dicht`,
          lot.opened && `1 open, nog ± ${formatRounded(counted.rest, product)}`,
        ]
          .filter(Boolean)
          .join(" + ");

  return (
    <section className="lot" aria-label={title}>
      {lot.variety && <p className="variety">{lot.variety}</p>}
      <div className="section-head">
        <h2>{title}</h2>
        {amount !== null && (size !== null || product.unit === "stuks") && (
          <div className="stepper">
            <button
              type="button"
              className="icon"
              aria-label="Eén minder"
              onClick={() => setAmount(Math.max(0, amount - (size ?? 1)))}
            >
              <Icon path={icons.remove} />
            </button>
            <button
              type="button"
              className="icon"
              aria-label="Eén meer"
              onClick={() => setAmount(amount + (size ?? 1))}
            >
              <Icon path={icons.add} />
            </button>
          </div>
        )}
      </div>

      {amount === null &&
        product.counted &&
        (filling ? (
          <ul>
            <EditPurchase
              products={[product]}
              name={product.name}
              fixedName
              onSave={(_, found) => fillIn(found)}
              onCancel={() => setFilling(false)}
            />
          </ul>
        ) : (
          <button type="button" className="secondary" onClick={() => setFilling(true)}>
            Hoeveel is het?
          </button>
        ))}
      {size !== null && counted && (
        <>
          <p className="hint">{lot.opened ? "Nog over in de open verpakking" : "Aangebroken?"}</p>
          <div className="chips levels" role="group" aria-label="Open verpakking">
            {LEVELS.map(([label, level]) => (
              <button
                key={label}
                type="button"
                className="chip"
                aria-pressed={lot.opened && Math.abs(counted.rest / size - level) < 0.01}
                onClick={() => setAmount(base + level * size, level > 0)}
              >
                {label}
              </button>
            ))}
            {lot.opened && (
              <button
                type="button"
                className="chip"
                onClick={() => setAmount(closedAmount + size, false)}
              >
                Toch dicht
              </button>
            )}
          </div>
        </>
      )}
      {amount !== null && product.unit !== "stuks" && (
        <ExactAmount key={amount} amount={amount} product={product} onChange={setAmount} />
      )}

      <div className="chips" role="group" aria-label="Plek">
        <PlaceChips
          value={lot.place}
          onChange={(place) => sync.change({ type: "stock_edit", id: lot.id, place })}
        />
      </div>
      {lot.place === "freezer" && size !== null && amount !== null && amount > size && (
        <button
          type="button"
          className="text"
          onClick={() =>
            sync.change({
              type: "stock_move",
              id: lot.id,
              new_id: newId(),
              amount: size,
              place: "fridge",
              best_before: null,
            })
          }
        >
          Eén verpakking naar de koelkast
        </button>
      )}
      {lot.opened && lot.place === "pantry" && counted && counted.closed > 0 && (
        <button
          type="button"
          className="text"
          onClick={() =>
            sync.change({
              type: "stock_move",
              id: lot.id,
              new_id: newId(),
              amount: counted.rest,
              place: "fridge",
              best_before: lot.best_before,
            })
          }
        >
          Open verpakking naar de koelkast
        </button>
      )}
      {lot.opened && (
        <Field label="Aangebroken op">
          {(field) => (
            <input
              id={field}
              type="date"
              value={lot.opened_on ?? ""}
              max={today()}
              onChange={(event) =>
                sync.change({
                  type: "stock_edit",
                  id: lot.id,
                  opened_on: event.target.value || null,
                })
              }
            />
          )}
        </Field>
      )}
      {until?.opened && (
        <p className={isUrgent(until.day) ? "hint urgent" : "hint"}>
          {describeDay(until).replace(/^aangebroken, /, "Na openen ")}
        </p>
      )}
      {lot.thawed_on && <p className="hint">Ontdooid op {shortDay(lot.thawed_on)}</p>}

      <Field label="Houdbaar tot">
        {(field) => (
          <input
            id={field}
            type="date"
            className={lot.best_before && isUrgent(lot.best_before) ? "urgent" : undefined}
            value={lot.best_before ?? ""}
            onChange={(event) =>
              sync.change({
                type: "stock_edit",
                id: lot.id,
                best_before: event.target.value || null,
              })
            }
          />
        )}
      </Field>
      <Variety
        key={lot.variety}
        value={lot.variety ?? ""}
        onChange={(variety) =>
          sync.change({ type: "stock_edit", id: lot.id, variety: readVariety(variety, product) })
        }
      />
      <div className="actions">
        <button
          type="button"
          className="text danger"
          onClick={() => {
            sync.change({ type: "stock_remove", ids: [lot.id] });
            showToast({
              text: `${product.name} uit de voorraad gehaald.`,
              undo: () => sync.change({ type: "stock_restore", ids: [lot.id] }),
            });
          }}
        >
          {amount === null ? "Dit is op" : "Uit de voorraad halen"}
        </button>
      </div>
    </section>
  );
}

function Variety({ value, onChange }: { value: string; onChange: (text: string) => void }) {
  const [text, setText] = useState(value);
  return (
    <Field label="Soort">
      {(field) => (
        <input
          id={field}
          value={text}
          placeholder="Mag leeg, bijvoorbeeld penne"
          maxLength={200}
          autoComplete="off"
          enterKeyHint="done"
          onChange={(event) => setText(event.target.value)}
          onBlur={() => text.trim() !== value && onChange(text)}
          onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
        />
      )}
    </Field>
  );
}

interface ExactAmountProps {
  amount: number;
  product: Product;
  onChange: (amount: number) => void;
}

function ExactAmount({ amount, product, onChange }: ExactAmountProps) {
  const shown = formatSize(amount, product.unit);
  const [text, setText] = useState(shown);
  const typed = parseSize(text, product.unit);
  const save = () => {
    if (typed === null) {
      setText(shown);
    } else if (text !== shown) {
      onChange(typed);
    }
  };
  return (
    <Field label="Hoeveel is er in totaal nog?">
      {(field) => (
        <input
          id={field}
          value={text}
          maxLength={20}
          autoComplete="off"
          enterKeyHint="done"
          onChange={(event) => setText(event.target.value)}
          onBlur={save}
          onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
        />
      )}
    </Field>
  );
}
