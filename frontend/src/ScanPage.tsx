import { useState } from "react";
import { formatPurchase, formatStock, purchase } from "./amounts";
import { Camera } from "./Camera";
import { formatServings } from "./Leftovers";
import { LinkBarcode } from "./LinkBarcode";
import { formatTotal, placeName, PLACES, toLot } from "./lots";
import { type Item, type Lot, newId, type Place, type Product, type StockChange } from "./model";
import { usualSize } from "./needs";
import { Pack } from "./Pack";
import { addToList, findItem, pick } from "./purchase";
import { stillToBuy, takeEmpty, varietyRank } from "./scan";
import { Header, Icon, icons, NoData, type ScanMode, useShell } from "./shell";
import { LotCard, PlaceChips } from "./Stock";
import { StockRules } from "./StockRules";

const MODES: [ScanMode, string, string][] = [
  ["in", "Inboeken", "Scan wat je hebt gekocht. Scan je hetzelfde nog eens, dan telt het erbij."],
  ["empty", "Leeg", "Scan een lege verpakking. Die gaat uit de voorraad."],
  ["check", "Controleren", "Scan wat er ligt, en zie wat de app denkt dat er is."],
];

/** What was scanned since this page opened. */
interface PutIn {
  mode: "in";
  key: string;
  code: string;
  product_id: string;
  size: number | null;
  variety: string | null;
  lot: string;
  /** False for what we do not count, and was there already. */
  added: boolean;
  /** What was in the stock already, and can be this very pack. */
  earlier: string[];
  /** For every scan: how it was on the shopping list before that. */
  listed: (Item | undefined)[];
}
interface ThrownOut {
  mode: "empty";
  key: string;
  code: string;
  product_id: string;
  size: number | null;
  variety: string | null;
  /** Null if there was nothing in the stock. */
  undo: StockChange[] | null;
}
type Scanned = PutIn | ThrownOut;

/** What is checked already, for as long as the app is open. */
let seenBefore: ReadonlySet<string> = new Set();
let placeBefore: Place = "pantry";
const seenKey = (place: Place, lot: Lot) =>
  `${place}:${lot.product_id ?? lot.id}:${(lot.variety ?? "").toLocaleLowerCase("nl")}`;

/** What of this product is in this place: of this variety, or else what may be. */
function lotsHere(stock: Lot[], place: Place, { product_id, variety }: Omit<Checking, "code">): Lot[] {
  const all = stock.filter((lot) => lot.place === place && lot.product_id === product_id);
  const ranked = (rank: number) => all.filter((lot) => varietyRank(lot, variety) === rank);
  const same = ranked(0);
  return same.length > 0 ? same : ranked(1);
}

interface Checking {
  code: string;
  product_id: string;
  size: number | null;
  variety: string | null;
}

export function Scan({ mode = "in" }: { mode?: ScanMode }) {
  const { state, sync, navigate, showToast } = useShell();
  const [scanned, setScanned] = useState<Scanned[]>([]);
  const [linking, setLinking] = useState<string | null>(null);
  const [place, setPlace] = useState(placeBefore);
  const [checking, setChecking] = useState<Checking | null>(null);
  const [seen, setSeen] = useState(seenBefore);
  const { cookbook } = state;

  const changeSeen = (keys: ReadonlySet<string>) => {
    seenBefore = keys;
    setSeen(keys);
  };

  const putIn = (code: string, product: Product, size: number | null, variety: string | null) => {
    const { items, cookbook: now } = sync.getState();
    const listed = findItem(items, product.name, product);
    const before = scanned.find(
      (row): row is PutIn =>
        row.mode === "in" &&
        row.product_id === product.id &&
        row.size === size &&
        row.variety === variety,
    );
    const lot = now!.stock.find((row) =>
      before ? row.id === before.lot : !product.counted && row.product_id === product.id,
    );
    let row: PutIn;
    if (lot) {
      if (lot.amount !== null) {
        sync.change({ type: "stock_change", id: lot.id, amount: lot.size ?? size ?? 1 });
      }
      row = before ?? {
        ...{ mode: "in", key: newId(), code, product_id: product.id, size, variety },
        ...{ lot: lot.id, added: false, earlier: [], listed: [] },
      };
    } else {
      const own = scanned.map((other) => (other.mode === "in" ? other.lot : null));
      const earlier = now!.stock
        .filter((other) => other.product_id === product.id && varietyRank(other, variety) < 2)
        .flatMap(({ id }) => (own.includes(id) ? [] : [id]));
      row = {
        ...{ mode: "in", key: newId(), code, product_id: product.id, size, variety },
        ...{ lot: newId(), added: true, earlier, listed: [] },
      };
      sync.change({
        type: "stock_add",
        id: row.lot,
        product_id: product.id,
        place: product.last_place ?? "pantry",
        variety,
        ...toLot({ quantity: "", count: 1, size }, product),
      });
    }
    if (listed) {
      const left = stillToBuy(listed, size, product);
      sync.change(
        left
          ? { type: "edit", id: listed.id, product_id: product.id, ...left }
          : { type: "remove", ids: [listed.id] },
      );
    }
    // What was scanned last is on top.
    setScanned([
      { ...row, listed: [...row.listed, listed] },
      ...scanned.filter((other) => other !== before),
    ]);
  };

  const throwOut = (code: string, product: Product, size: number | null, variety: string | null) => {
    const taken = takeEmpty(sync.getState().cookbook!.stock, product, size, variety);
    if (taken) {
      sync.change(taken.change);
    }
    setScanned([
      {
        ...{ mode: "empty", key: newId(), code, product_id: product.id, size, variety },
        undo: taken?.undo ?? null,
      },
      ...scanned,
    ]);
  };

  const use = (code: string, product: Product, size: number | null, variety: string | null) => {
    if (mode === "in") {
      putIn(code, product, size, variety);
    } else if (mode === "empty") {
      throwOut(code, product, size, variety);
    } else {
      const scan = { code, product_id: product.id, size, variety };
      const found = lotsHere(sync.getState().cookbook!.stock, place, scan);
      setChecking(scan);
      changeSeen(new Set([...seen, ...found.map((lot) => seenKey(place, lot))]));
    }
  };

  const onCode = (code: string) => {
    const now = sync.getState().cookbook;
    const known = now?.barcodes.find((row) => row.id === code);
    const product = now?.products.find((row) => row.id === known?.product_id);
    if (product) {
      use(code, product, known!.size, known!.variety);
    } else {
      setLinking(code);
    }
  };

  /** Undo the last scan of this, or all of them. */
  const undo = (row: Scanned, all: boolean) => {
    let left: Scanned[] = [];
    if (row.mode === "empty") {
      row.undo?.forEach((change) => sync.change(change));
    } else {
      const scans = all ? 0 : row.listed.length - 1;
      const lot = sync.getState().cookbook!.stock.find(({ id }) => id === row.lot);
      const step = lot?.size ?? 1;
      if (row.added && lot) {
        if (scans > 0 && lot.amount !== null && lot.amount > step) {
          sync.change({ type: "stock_change", id: lot.id, amount: -step });
          left = [{ ...row, listed: row.listed.slice(0, scans) }];
        } else {
          sync.change({ type: "stock_remove", ids: [lot.id] });
        }
      }
      const item = row.listed.slice(scans).find(Boolean);
      if (item) {
        const { id, product_id } = item;
        sync.change({ type: "restore", ids: [id] });
        sync.change({ type: "edit", id, product_id: product_id ?? undefined, ...pick(item) });
      }
    }
    setScanned(scanned.flatMap((other) => (other === row ? left : [other])));
  };

  /** It was not bought but lay there already, so it has to be in the stock only once. */
  const wasThere = (row: PutIn, lot: Lot, product: Product) => {
    undo(row, true);
    if (row.variety && !lot.variety) {
      sync.change({ type: "stock_edit", id: lot.id, variety: row.variety });
    }
    showToast({ text: `${product.name} staat nu één keer in de voorraad.` });
  };

  const isCheck = mode === "check";
  const rows = scanned.filter((row) => row.mode === mode);

  return (
    <>
      <Header title="Scannen" withBack />
      <main>
        {!cookbook ? (
          <NoData />
        ) : (
          <>
            <div className="chips" role="group" aria-label="Wat wil je doen?">
              {MODES.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className="chip"
                  aria-pressed={value === mode}
                  // The way back from a product leads here again.
                  onClick={() => navigate({ page: "scan", mode: value }, true)}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="hint">{MODES.find(([value]) => value === mode)![2]}</p>
            <Camera paused={linking !== null} onCode={onCode} />
            {linking && (
              <LinkBarcode
                key={linking}
                code={linking}
                onDone={(product, size, variety) => {
                  setLinking(null);
                  use(linking, product, size, variety);
                }}
                onCancel={() => setLinking(null)}
              />
            )}
            {!isCheck && rows.length > 0 && (
              <ul className="spaced" aria-label="Gescand">
                {rows.map((row) => {
                  const product = cookbook.products.find(({ id }) => id === row.product_id);
                  const common = {
                    onUndo: () => undo(row, false),
                    onOther: () => {
                      undo(row, true);
                      setLinking(row.code);
                    },
                  };
                  return !product ? null : row.mode === "in" ? (
                    <PutInRow
                      key={row.key}
                      {...{ row, product, ...common }}
                      onWasThere={(lot) => wasThere(row, lot, product)}
                    />
                  ) : (
                    <ThrownOutRow key={row.key} row={row} product={product} {...common} />
                  );
                })}
              </ul>
            )}
            {isCheck && (
              <Check
                {...{ place, seen, checking }}
                onPlace={(value) => {
                  placeBefore = value;
                  setPlace(value);
                  setChecking(null);
                }}
                onSeen={changeSeen}
              />
            )}
          </>
        )}
      </main>
    </>
  );
}

interface RowProps<T> {
  row: T;
  product: Product;
  onUndo: () => void;
  /** The barcode belongs to something else. */
  onOther: () => void;
}

function RowActions({ onUndo, onOther }: Pick<RowProps<never>, "onUndo" | "onOther">) {
  return (
    <div className="actions">
      <button type="button" className="text" onClick={onUndo}>
        Ongedaan maken
      </button>
      <button type="button" className="text push" onClick={onOther}>
        Ander product
      </button>
    </div>
  );
}

interface PutInProps extends RowProps<PutIn> {
  onWasThere: (lot: Lot) => void;
}

function PutInRow({ row, product, onUndo, onOther, onWasThere }: PutInProps) {
  const { state, sync } = useShell();
  const lot = state.cookbook!.stock.find(({ id }) => id === row.lot);
  if (!lot) {
    return null;
  }
  const { size, amount } = lot;
  const step = size ?? 1;
  const earlier = state.cookbook!.stock.filter(({ id }) => row.earlier.includes(id));
  const listed = row.listed.find(Boolean);
  const item = listed && state.items.find(({ id }) => id === listed.id);
  return (
    <li className="put-away">
      <div className="row head">
        <span className="label">
          <span className="product">
            {product.name}
            {row.variety && ` (${row.variety})`}
          </span>
          <span className="person">
            {!row.added
              ? "Stond al in de voorraad"
              : amount === null
                ? "In huis"
                : formatPurchase(amount / step, size, product)}
            {listed && (item ? ` · nog ${item.quantity} op de lijst` : " · van de lijst gehaald")}
          </span>
        </span>
        {row.added && amount !== null && (
          <div className="stepper">
            <button
              type="button"
              className="icon"
              aria-label={`Eén ${product.name} minder`}
              disabled={amount <= step}
              onClick={() => sync.change({ type: "stock_change", id: lot.id, amount: -step })}
            >
              <Icon path={icons.remove} />
            </button>
            <button
              type="button"
              className="icon"
              aria-label={`Eén ${product.name} meer`}
              onClick={() => sync.change({ type: "stock_change", id: lot.id, amount: step })}
            >
              <Icon path={icons.add} />
            </button>
          </div>
        )}
      </div>
      <div className="extra">
        {row.listed.length === 1 && earlier.length > 0 && (
          <div className="notice">
            <p>Er stond al {product.name} in de voorraad. Is dit een verpakking die er al was?</p>
            <div className="chips">
              {earlier.map((other) => (
                <button
                  key={other.id}
                  type="button"
                  className="chip"
                  onClick={() => onWasThere(other)}
                >
                  Ja, {formatTotal([other], product)} in de {placeName(other.place).toLowerCase()}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="chips" role="group" aria-label={`Plek van ${product.name}`}>
          <PlaceChips
            value={lot.place}
            onChange={(place) => sync.change({ type: "stock_edit", id: lot.id, place })}
          />
        </div>
        <label className="date">
          Houdbaar tot
          <input
            type="date"
            value={lot.best_before ?? ""}
            onChange={(event) =>
              sync.change({ type: "stock_edit", id: lot.id, best_before: event.target.value || null })
            }
          />
        </label>
        <RowActions onUndo={onUndo} onOther={onOther} />
      </div>
    </li>
  );
}

function ThrownOutRow({ row, product, onUndo, onOther }: RowProps<ThrownOut>) {
  const { state, sync } = useShell();
  const lots = state.cookbook!.stock.filter((lot) => lot.product_id === product.id);
  const item = findItem(state.items, product.name, product);
  const size = row.size ?? usualSize(product);
  const left = lots.length > 0 ? `Nog ${formatTotal(lots, product)} in huis` : "Dit was de laatste";
  return (
    <li className="put-away">
      <div className="row head">
        <span className="label">
          <span className="product">
            {product.name}
            {row.variety && ` (${row.variety})`}
          </span>
          <span className="person">
            {row.undo ? left : "Stond niet in de voorraad"}
          </span>
        </span>
        {item && !item.checked ? (
          <span className="person">Staat op de lijst</span>
        ) : (
          <button
            type="button"
            className="secondary"
            onClick={() => addToList(sync, product, purchase(1, size, product))}
          >
            Op de lijst
          </button>
        )}
      </div>
      <div className="extra">
        <RowActions onUndo={onUndo} onOther={onOther} />
      </div>
    </li>
  );
}

interface CheckProps {
  place: Place;
  seen: ReadonlySet<string>;
  /** What was scanned last. */
  checking: Checking | null;
  onPlace: (place: Place) => void;
  onSeen: (keys: ReadonlySet<string>) => void;
}

/** Walk past everything in one place. What nobody sees there is probably gone. */
function Check({ place, seen, checking, onPlace, onSeen }: CheckProps) {
  const { state, sync, navigate, showToast } = useShell();
  const { products, stock } = state.cookbook!;
  const here = stock.filter((lot) => lot.place === place);
  const groups = new Map<string, Lot[]>();
  for (const lot of here) {
    const key = seenKey(place, lot);
    groups.set(key, [...(groups.get(key) ?? []), lot]);
  }
  const rows = [...groups]
    .map(([key, lots]) => {
      const product = products.find(({ id }) => id === lots[0]!.product_id);
      const { name, variety } = lots[0]!;
      const label = product?.name ?? name ?? "";
      return { key, lots, product, name: variety ? `${label} (${variety})` : label };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "nl"));
  const toSee = rows.filter(({ key }) => !seen.has(key));
  const done = rows.filter(({ key }) => seen.has(key));

  const product = products.find(({ id }) => id === checking?.product_id);
  // One that the shop made itself is not known.
  const barcode = state.cookbook!.barcodes.find(({ id }) => id === checking?.code);
  const lots = checking ? lotsHere(stock, place, checking) : [];
  const elsewhere = product
    ? PLACES.filter(([value]) =>
        value !== place && lotsHere(stock, value, checking!).length > 0,
      ).map(([value]) => placeName(value).toLowerCase())
    : [];

  const toggle = (key: string) => {
    const keys = new Set(seen);
    if (!keys.delete(key)) {
      keys.add(key);
    }
    onSeen(keys);
  };
  const amountOf = (row: (typeof rows)[number]) =>
    row.product ? formatTotal(row.lots, row.product) : formatServings(row.lots[0]!);

  return (
    <>
      <div className="chips" role="group" aria-label="Plek">
        <PlaceChips value={place} onChange={onPlace} />
      </div>
      {product && (
        <section aria-label={product.name}>
          <h2 className="spaced">
            {product.name}
            {checking!.variety && ` (${checking!.variety})`}
          </h2>
          {lots.length === 0 && (
            <div className="notice">
              <p>
                Volgens de app ligt dit hier niet
                {elsewhere.length > 0 && `, maar wel in de ${elsewhere.join(" en ")}`}.
              </p>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  sync.change({
                    type: "stock_add",
                    id: newId(),
                    product_id: product.id,
                    place,
                    variety: checking!.variety,
                    ...toLot({ quantity: "", count: 1, size: checking!.size }, product),
                  });
                  const added = lotsHere(sync.getState().cookbook!.stock, place, checking!);
                  onSeen(new Set([...seen, ...added.map((lot) => seenKey(place, lot))]));
                }}
              >
                {checking!.size === null
                  ? "Toevoegen"
                  : `${formatStock(checking!.size, product)} toevoegen`}
              </button>
            </div>
          )}
          {lots.map((lot) => (
            <LotCard key={lot.id} lot={lot} product={product} />
          ))}
          <StockRules key={product.id} product={product} />
          {barcode && <Pack key={barcode.id} {...{ barcode, product }} />}
        </section>
      )}
      {rows.length === 0 && (
        <p className="empty">Volgens de app ligt hier niets.</p>
      )}
      {toSee.length > 0 && (
        <section aria-label="Nog niet gezien">
          <h2 className="spaced">Nog niet gezien ({toSee.length})</h2>
          <p className="hint">Heeft iets geen barcode? Vink het dan hier af.</p>
          <ul>
            {toSee.map((row) => (
              <li key={row.key}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={false}
                  className="toggle"
                  onClick={() => toggle(row.key)}
                >
                  <span className="box" />
                  <span className="label">
                    <span className="product">{row.name}</span>
                    <span className="person">{amountOf(row)}</span>
                  </span>
                </button>
                <button
                  type="button"
                  className="text danger"
                  aria-label={`${row.name} is op`}
                  onClick={() => {
                    const ids = row.lots.map(({ id }) => id);
                    sync.change({ type: "stock_remove", ids });
                    showToast({
                      text: `${row.name} uit de voorraad gehaald.`,
                      undo: () => sync.change({ type: "stock_restore", ids }),
                    });
                  }}
                >
                  Is op
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {rows.length > 0 && toSee.length === 0 && (
        <p className="empty">Alles in de {placeName(place).toLowerCase()} is gezien.</p>
      )}
      {done.length > 0 && (
        <section aria-label="Gezien">
          <h2 className="spaced">Gezien ({done.length})</h2>
          <ul>
            {done.map((row) => (
              <li key={row.key}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked
                  className="toggle ticked"
                  onClick={() => toggle(row.key)}
                >
                  <span className="box">
                    <Icon path={icons.check} />
                  </span>
                  <span className="label">
                    <span className="product">{row.name}</span>
                    <span className="person">{amountOf(row)}</span>
                  </span>
                </button>
                <button
                  type="button"
                  className="icon"
                  aria-label={`${row.name} aanpassen`}
                  onClick={() =>
                    navigate(
                      row.product
                        ? { page: "stock-product", id: row.product.id }
                        : { page: "leftover", id: row.lots[0]!.id },
                    )
                  }
                >
                  <Icon path={icons.edit} />
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="text"
            onClick={() => onSeen(new Set([...seen].filter((key) => !key.startsWith(`${place}:`))))}
          >
            Opnieuw beginnen
          </button>
        </section>
      )}
    </>
  );
}
