import { useState } from "react";
import { allocateInOrder, candidates, type Line } from "./allocation";
import { formatStock, parseSize } from "./amounts";
import { byId, type CookbookRows, type Lot, type Meal, newId, productOf, type Take } from "./model";
import { Header, Icon, icons, NoData, useShell } from "./shell";
import { LeftoverFields, newLeftover, toLeftoverOp } from "./Leftovers";
import { formatRounded, formatTotal, totalOf, varietiesOf } from "./lots";
import { restsOf } from "./rests";

export function Cook({ id }: { id: string }) {
  const { state } = useShell();
  const meal = state.cookbook?.meals.find((row) => row.id === id);
  // The meal stays on the screen while it is being saved.
  const [first] = useState(state.cookbook);
  return state.cookbook && meal && first ? (
    <CookForm meal={meal} cookbook={first} />
  ) : (
    <>
      <Header title="Gekookt" withBack />
      <main>
        {state.cookbook ? <p className="empty">Deze maaltijd is verwijderd.</p> : <NoData />}
      </main>
    </>
  );
}

/** One product of the recipe that can be in several lots. */
interface Row {
  line: Line;
  /** Those of which we know the amount, in the order in which to use them. */
  lots: Lot[];
}

function CookForm({ meal, cookbook }: { meal: Meal; cookbook: CookbookRows }) {
  const { sync, showToast, back } = useShell();
  const [texts, setTexts] = useState<Record<number, string>>({});
  /** Which pasta, if there are several. */
  const [varieties, setVarieties] = useState<Record<number, string>>({});
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [leftover, setLeftover] = useState(() => newLeftover(0));

  const name = cookbook.recipes.find((recipe) => recipe.id === meal.recipe_id)?.name ?? meal.name;
  const products = byId(cookbook.products);
  const lines =
    allocateInOrder([meal], cookbook.recipes, cookbook.products, cookbook.stock).get(meal.id) ?? [];
  const uncounted = new Map<string, Lot>();
  const rows: Row[] = [];
  const absent: string[] = [];
  for (const line of lines) {
    if (line.product.always_there) {
      continue;
    }
    const lots = candidates(line.product, products, cookbook.stock);
    const counted = lots.filter((lot) => lot.amount !== null);
    lots.filter((lot) => lot.amount === null).forEach((lot) => uncounted.set(lot.id, lot));
    if (counted.length) {
      rows.push({ line, lots: counted });
    } else if (!lots.length && !absent.includes(line.product.name)) {
      absent.push(line.product.name);
    }
  }

  const rests = meal.cooked ? [] : restsOf(meal, cookbook);
  /** The first row that uses it, because a sauce can need it too. */
  const restOf = (index: number) =>
    rests.find(
      ({ lot }) =>
        rows.findIndex(({ line }) => line.takes.some((take) => take.lot.id === lot.id)) === index,
    );

  const nameOf = (lot: Lot) => productOf(lot, products).name;
  const proposed = ({ line, lots }: Row, extra = 0) => {
    const taken = line.takes.reduce((sum, take) => sum + (take.amount ?? 0), extra);
    return taken > 0 ? formatStock(Math.round(taken * 10) / 10, productOf(lots[0]!, products)) : "";
  };

  const save = () => {
    const left = new Map(cookbook.stock.map((lot) => [lot.id, lot.amount ?? 0]));
    const takes = new Map<string, Take>();
    for (const [index, row] of rows.entries()) {
      const text = texts[index] ?? proposed(row);
      if (/^\s*(0.*)?$/.test(text) && parseSize(text, row.line.product.unit) === null) {
        continue;
      }
      const { unit, teaspoon } = row.line.product;
      let wanted = parseSize(
        row.line.product.leftover ? text.replace(/\s*porties?\s*$/i, "") : text,
        unit,
        teaspoon,
      );
      if (wanted === null) {
        setProblem(`Hoeveel ${row.line.product.name} is er gebruikt? “${text}” is niet te lezen.`);
        return;
      }
      const first = varieties[index];
      const inOrder = [...row.lots].sort(
        (a, b) => Number(b.variety === first) - Number(a.variety === first),
      );
      for (const lot of first ? inOrder : row.lots) {
        const amount = Math.min(wanted, left.get(lot.id)!);
        if (amount > 1e-6) {
          left.set(lot.id, left.get(lot.id)! - amount);
          wanted -= amount;
          takes.set(lot.id, { id: lot.id, amount: (takes.get(lot.id)?.amount ?? 0) + amount });
        }
      }
    }
    for (const lot of uncounted.values()) {
      if (ticked[lot.id]) {
        takes.set(lot.id, { id: lot.id, amount: null });
      }
    }
    const used = [...takes.values()];
    sync.change({ type: "cook", id: meal.id, cooked: true, takes: used });
    const leftoverId = newId();
    if (leftover.servings > 0) {
      sync.change(toLeftoverOp(leftoverId, name, leftover));
    }
    back();
    showToast({
      text: used.length ? "De voorraad is bijgewerkt. Eet smakelijk!" : "Eet smakelijk!",
      undo: () => {
        sync.change({ type: "cook", id: meal.id, cooked: false, takes: used });
        if (leftover.servings > 0) {
          sync.change({ type: "stock_remove", ids: [leftoverId] });
        }
      },
    });
  };

  return (
    <div className="page">
      <Header title="Gekookt" withBack>
        <button type="button" className="primary" disabled={meal.cooked} onClick={save}>
          Afboeken
        </button>
      </Header>
      <main>
        {problem && (
          <p className="notice warning" role="alert">
            {problem}
          </p>
        )}
        <h2>{name}</h2>
        {meal.cooked && <p className="hint">Dit is al afgeboekt.</p>}
        {rows.length > 0 && (
          <>
            <p className="hint">Dit gaat van de voorraad af. Pas aan wat niet klopt.</p>
            <ul>
              {rows.map((row, index) => {
                const { product } = row.line;
                const total = formatTotal(row.lots, product);
                const names = [...new Set(row.lots.map(nameOf))];
                const rest = restOf(index);
                const kinds = varietiesOf(row.lots);
                const isMixed = new Set(row.lots.map((lot) => lot.variety || "")).size > 1;
                const enough = (totalOf(row.lots) ?? 0) >= (row.line.needed ?? 0) - 1e-6;
                return (
                  <li key={index} className="take">
                    <label className="label">
                      <span className="product">{product.name}</span>
                      <span className="person">
                        {`van ${total}`}
                        {names.some((name) => name !== product.name) && ` (${names.join(", ")})`}
                        {!enough && `, nodig is ${formatRounded(row.line.needed!, product)}`}
                      </span>
                      <input
                        aria-label={`Gebruikt van ${product.name}`}
                        placeholder="Niets"
                        value={texts[index] ?? proposed(row)}
                        maxLength={20}
                        autoComplete="off"
                        onChange={(event) => {
                          setTexts({ ...texts, [index]: event.target.value });
                          setProblem(null);
                        }}
                      />
                    </label>
                    {isMixed && (
                      <div className="chips" role="group" aria-label={`Welke ${product.name}`}>
                        {kinds.map((kind) => (
                          <button
                            key={kind}
                            type="button"
                            className="chip"
                            aria-pressed={varieties[index] === kind}
                            onClick={() =>
                              setVarieties({
                                ...varieties,
                                [index]: varieties[index] === kind ? "" : kind,
                              })
                            }
                          >
                            {kind}
                          </button>
                        ))}
                      </div>
                    )}
                    {rest && (
                      <button
                        type="button"
                        className="chip"
                        aria-pressed={texts[index] === proposed(row, rest.amount)}
                        onClick={() => {
                          const all = proposed(row, rest.amount);
                          setTexts({
                            ...texts,
                            [index]: texts[index] === all ? proposed(row) : all,
                          });
                          setProblem(null);
                        }}
                      >
                        Ook de laatste {formatRounded(rest.amount, rest.product)} opgemaakt
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}
        {uncounted.size > 0 && (
          <section>
            <h2 className="spaced">Is er iets op?</h2>
            <ul>
              {[...uncounted.values()].map((lot) => (
                <li key={lot.id}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={Boolean(ticked[lot.id])}
                    className={ticked[lot.id] ? "toggle ticked" : "toggle"}
                    onClick={() => setTicked({ ...ticked, [lot.id]: !ticked[lot.id] })}
                  >
                    <span className="box">{ticked[lot.id] && <Icon path={icons.check} />}</span>
                    <span className="label">
                      <span className="product">{nameOf(lot)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!meal.cooked && !meal.leftover && (
          <section className="lot">
            <h2>Blijft er iets over?</h2>
            <LeftoverFields value={leftover} onChange={setLeftover} />
          </section>
        )}
        {absent.length > 0 && (
          <p className="hint spaced">Niet in de voorraad: {absent.join(", ")}</p>
        )}
      </main>
    </div>
  );
}
