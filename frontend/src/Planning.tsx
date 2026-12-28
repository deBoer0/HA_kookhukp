import { useMemo, useState } from "react";
import { allocate, allocateInOrder, findThaws, type Line, type Thaw } from "./allocation";
import { isInCloves, type Purchase } from "./amounts";
import { addDays, daysBetween, longDay, mondayOf, shortDay, today, weekTitle } from "./dates";
import { Field, SaveButton } from "./fields";
import {
  emptyLine,
  IngredientFields,
  type Known,
  readAdding,
  toIngredients,
  toLines,
} from "./IngredientFields";
import {
  byId,
  byMoment,
  type CookbookRequest,
  type CookbookRows,
  type Ingredient,
  type Lot,
  type Meal,
  kindsOf,
  newId,
  type Product,
  type Recipe,
  sameName,
  type Slot,
  SLOT_NAMES,
  SLOTS,
} from "./model";
import {
  collectNeeds,
  type Doubt,
  findDoubts,
  inSpoons,
  isToShop,
  formatNeed,
  isShort,
  type Need,
  suggestPurchase,
} from "./needs";
import { hasProducts } from "./parts";
import { addToList, EditPurchase, findItem, pick } from "./purchase";
import { findRests, type Rest } from "./rests";
import { requestProblem, servings, Stepper } from "./Recipes";
import { ChooseSauces } from "./Sauces";
import { Header, Icon, icons, type MealStart, NoData, useShell } from "./shell";
import { familyOf, isFor, mainRecipes, usualVariant } from "./variants";
import { changesToTotal, formatRounded, formatTotal, placeName, readTotal, totalOf } from "./lots";
import { type Ready, readyToEat, suggest, type Suggestion } from "./suggestions";
import { ThawLine, ThawTime, thawDeadline, thawNames } from "./thaw";

const recipeOf = (meal: Meal, cookbook: CookbookRows) =>
  cookbook.recipes.find((recipe) => recipe.id === meal.recipe_id);

export function Planning({ week }: { week?: string }) {
  const { state, navigate } = useShell();
  const { cookbook } = state;
  const monday = week ?? mondayOf(today());
  const days = Array.from({ length: 7 }, (_, index) => addDays(monday, index));
  const upcoming = cookbook?.meals.filter((meal) => !meal.cooked && meal.date >= today()) ?? [];
  const allocated = cookbook ? allocate(upcoming, cookbook) : new Map<string, Line[]>();
  const thaws = cookbook ? findThaws(cookbook) : [];
  const goTo = (start: string) => navigate({ page: "planning", week: start }, true);

  return (
    <>
      <Header title="Planning" />
      <main>
        {!cookbook && <NoData />}
        {cookbook && (
          <>
            <div className="bar">
              <button
                type="button"
                className="primary grow"
                onClick={() => navigate({ page: "make-list" })}
              >
                Lijst maken
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => navigate({ page: "weekly" })}
              >
                Elke week
              </button>
            </div>
            <div className="week">
              <button
                type="button"
                className="icon"
                aria-label="Vorige week"
                onClick={() => goTo(addDays(monday, -7))}
              >
                <Icon path={icons.previous} />
              </button>
              <h2>{weekTitle(monday)}</h2>
              <button
                type="button"
                className="icon"
                aria-label="Volgende week"
                onClick={() => goTo(addDays(monday, 7))}
              >
                <Icon path={icons.next} />
              </button>
            </div>
            {days.map((day) => (
              <Day key={day} day={day} cookbook={cookbook} allocated={allocated} thaws={thaws} />
            ))}
          </>
        )}
      </main>
    </>
  );
}

/** A product can be in a recipe and also in a recipe that is part of it. */
function mergeLines(lines: Line[]): Line[] {
  const merged = new Map<string, Line>();
  for (const line of lines) {
    if (line.optional || line.pinch) {
      continue;
    }
    const other = merged.get(line.product.id);
    const add = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b);
    merged.set(
      line.product.id,
      other
        ? {
            ...other,
            needed: add(other.needed, line.needed),
            missing: add(other.missing, line.missing),
            takes: [...other.takes, ...line.takes],
          }
        : line,
    );
  }
  return [...merged.values()];
}

/** What to know about the stock for one meal. */
function stockNotes(
  lines: Line[],
  cookbook: CookbookRows,
  doubts: Doubt[],
  rests: Rest[] = [],
): { text: string; urgent: boolean }[] {
  // Without any stock this would only repeat the recipes.
  if (!cookbook.stock.some((lot) => lot.product_id)) {
    lines = lines.filter((line) => line.product.leftover);
  }
  const absent: string[] = [];
  const notes: { text: string; urgent: boolean }[] = [];
  for (const line of mergeLines(lines)) {
    const { product, needed, missing, takes } = line;
    const size = (amount: number) => formatRounded(amount, product);
    if (isShort(line)) {
      if (takes.length && needed !== null && missing !== null) {
        const left = `${size(needed - missing)} over`;
        notes.push({
          text: `Te weinig ${product.name}: ${size(needed)} nodig, ongeveer ${left}`,
          urgent: true,
        });
      } else {
        absent.push(product.name);
      }
      continue;
    }
    const doubt = doubts.find((row) => row.product.id === product.id);
    if (doubt && takes.some(({ lot }) => lot.product_id === product.id)) {
      const all = doubt.meals.length > 1 ? " voor alles wat gepland is" : "";
      notes.push({
        text: `Net genoeg ${product.name}: ${size(doubt.taken)} nodig${all}, nog ongeveer ${size(doubt.total)}`,
        urgent: false,
      });
    }
  }
  if (absent.length) {
    notes.push({ text: `Niet in huis: ${absent.join(", ")}`, urgent: false });
  }
  if (rests.length) {
    const names = rests.map(
      ({ product, amount }) => `${product.name} (${formatRounded(amount, product)})`,
    );
    notes.push({
      text: `Blijft over: ${names.join(", ")}. Dat is de week erna nergens voor nodig, dus maak het gerust op.`,
      urgent: false,
    });
  }
  return notes;
}

const productNames = (needs: Need[]) =>
  needs.length > 2
    ? `${needs.length} producten`
    : needs.map(({ product }) => product.name).join(" en ");

/** What meals still miss that are on the list already, while it is not on there itself. */
function stillToBuy(
  meals: Meal[],
  allocated: ReadonlyMap<string, Line[]>,
  cookbook: CookbookRows,
  items: Parameters<typeof findItem>[0],
): Need[] {
  const listed = meals.filter((meal) => meal.listed && !meal.cooked && allocated.has(meal.id));
  return collectNeeds(listed, byId(cookbook.recipes), byId(cookbook.products), allocated).filter(
    ({ likely, product }) => likely && !findItem(items, product.name, product),
  );
}

interface DoubtRowProps {
  doubt: Doubt;
  /** The names of the meals that need it. */
  meals: string[];
  onOk: () => void;
  onAmount: (total: number) => void;
  onBuy: () => void;
}

/** Ask to look in the cupboard before we rely on an estimate. */
function DoubtRow({ doubt, meals, onOk, onAmount, onBuy }: DoubtRowProps) {
  const { product, taken, total } = doubt;
  const [text, setText] = useState<string | null>(null);
  const typed = text === null ? null : readTotal(text, product);
  const unit = isInCloves(product) ? "tenen" : product.unit;
  const spoons = inSpoons(taken, product);
  return (
    <li className="put-away">
      <div className="extra doubt">
        <span className="product">{product.name}</span>
        <p className="person">
          {`${formatRounded(taken, product)}${spoons ? ` (± ${spoons})` : ""} nodig voor ${meals.join(", ")}. Volgens de voorraad is er ongeveer ${formatRounded(total, product)}.`}
        </p>
        {text === null ? (
          <div className="chips" role="group" aria-label={`${product.name} controleren`}>
            <button type="button" className="chip" onClick={onOk}>
              Genoeg
            </button>
            <button type="button" className="chip" onClick={() => setText("")}>
              Aantal aanpassen
            </button>
            <button type="button" className="chip" onClick={onBuy}>
              Op de lijst
            </button>
          </div>
        ) : (
          <form
            className="new-size"
            onSubmit={(event) => {
              event.preventDefault();
              if (typed !== null) {
                onAmount(typed);
              }
            }}
          >
            <input
              aria-label={`Hoeveel ${product.name} is er nog?`}
              placeholder={`Hoeveel ${unit}?`}
              value={text}
              maxLength={20}
              autoFocus
              autoComplete="off"
              enterKeyHint="done"
              onChange={(event) => setText(event.target.value)}
            />
            <button type="submit" className="secondary" disabled={typed === null}>
              Klaar
            </button>
          </form>
        )}
      </div>
    </li>
  );
}

interface DayProps {
  day: string;
  cookbook: CookbookRows;
  allocated: ReadonlyMap<string, Line[]>;
  thaws: Thaw[];
}

function Day({ day, cookbook, allocated, thaws }: DayProps) {
  const { state, sync, showToast, navigate } = useShell();
  const meals = cookbook.meals.filter((meal) => meal.date === day);
  const doubts = findDoubts(allocated, cookbook.stock);
  const rests = findRests(cookbook.meals, allocated, byId(cookbook.products));
  const allToBuy = stillToBuy(cookbook.meals, allocated, cookbook, state.items);
  return (
    <section className={day < today() ? "day past" : "day"} aria-label={longDay(day)}>
      <div className="section-head">
        <h3>{longDay(day)}</h3>
        <button
          type="button"
          className="icon"
          aria-label={`Maaltijd plannen op ${longDay(day)}`}
          onClick={() => navigate({ page: "edit-meal", date: day })}
        >
          <Icon path={icons.add} />
        </button>
      </div>
      {meals.length > 0 && (
        <ul>
          {meals.map((meal) => {
            const recipe = recipeOf(meal, cookbook);
            const sauces = cookbook.recipes.filter((row) => meal.sauces?.includes(row.id));
            const details = [
              sauces.length > 0 && `met ${sauces.map((row) => row.name).join(" en ")}`,
              meal.slot !== "dinner" && SLOT_NAMES[meal.slot],
              meal.leftover && "uit voorraad",
              (meal.recipe_id || meal.leftover) && servings(meal.servings),
              meal.cooked ? "gekookt" : meal.listed && "op de lijst gezet",
            ].filter(Boolean);
            const notes = stockNotes(
              allocated.get(meal.id) ?? [],
              cookbook,
              doubts,
              rests.get(meal.id),
            );
            const thaw = thaws.find((row) => row.meal.id === meal.id);
            // What is missing for this meal, but enough for the other ones too.
            const short = (allocated.get(meal.id) ?? []).filter(isShort);
            const toBuy = allToBuy.filter(
              ({ product }) => meal.listed && short.some((line) => line.product.id === product.id),
            );
            const canCook = (hasProducts(meal) || meal.leftover) && !meal.cooked && day <= today();
            return (
              <li key={meal.id} className="meal">
                <div className="row">
                  <button
                    type="button"
                    className="toggle"
                    onClick={() =>
                      navigate(
                        recipe
                          ? { page: "recipe", id: recipe.id, servings: meal.servings }
                          : { page: "edit-meal", id: meal.id },
                      )
                    }
                  >
                    <span className="label">
                      <span className="product">{recipe?.name ?? meal.name}</span>
                      {details.length > 0 && <span className="person">{details.join(" · ")}</span>}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="icon"
                    aria-label={`${recipe?.name ?? meal.name} wijzigen`}
                    onClick={() => navigate({ page: "edit-meal", id: meal.id })}
                  >
                    <Icon path={icons.edit} />
                  </button>
                </div>
                {(notes.length > 0 || toBuy.length > 0 || thaw || canCook || sauces.length > 0) && (
                  <div className="extra">
                    {notes.map(({ text, urgent }) => (
                      <p key={text} className={urgent ? "person urgent" : "person"}>
                        {text}
                      </p>
                    ))}
                    {toBuy.length > 0 && (
                      <button
                        type="button"
                        className="text"
                        onClick={() => {
                          toBuy.forEach((need) =>
                            addToList(sync, need.product, suggestPurchase(need)),
                          );
                          showToast({ text: `${productNames(toBuy)} op de lijst gezet.` });
                        }}
                      >
                        {productNames(toBuy)} op de lijst zetten
                      </button>
                    )}
                    {thaw && <ThawLine thaw={thaw} />}
                    {sauces.map((row) => (
                      <button
                        key={row.id}
                        type="button"
                        className="text"
                        onClick={() =>
                          navigate({ page: "recipe", id: row.id, servings: meal.servings })
                        }
                      >
                        Recept {row.name}
                      </button>
                    ))}
                    {canCook && (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => navigate({ page: "cook", id: meal.id })}
                      >
                        {meal.leftover ? "Opgegeten" : "Gekookt"}
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

interface EditMealProps {
  id?: string;
  start: MealStart;
}

export function EditMeal({ id, start }: EditMealProps) {
  const { state } = useShell();
  const meal = state.cookbook?.meals.find((row) => row.id === id);
  if (!state.cookbook || (id && !meal)) {
    return (
      <>
        <Header title="Maaltijd" withBack />
        <main>
          {state.cookbook ? <p className="empty">Deze maaltijd is verwijderd.</p> : <NoData />}
        </main>
      </>
    );
  }
  return <MealForm meal={meal} start={start} cookbook={state.cookbook} />;
}

interface MealFormProps {
  meal?: Meal;
  start: MealStart;
  cookbook: CookbookRows;
}

type Dish = Pick<Meal, "recipe_id" | "name" | "leftover">;

const readyText = ({ amount, places, best_before }: Ready) =>
  [
    amount === null ? "in huis" : servings(amount),
    places.map((place) => placeName(place).toLocaleLowerCase("nl")).join(" en "),
    best_before && `houdbaar tot ${shortDay(best_before)}`,
  ]
    .filter(Boolean)
    .join(" · ");

/** More than this pushes the other recipes too far down. */
const SUGGESTIONS = 5;

function suggestionText({ missing, present, total, tooLate }: Suggestion): string {
  const [names, rest] = [missing.slice(0, 4), missing.length - 4];
  return [
    missing.length
      ? `${present} van ${total} in huis, nog nodig: ${names.join(", ")}${rest > 0 ? ` en nog ${rest}` : ""}`
      : "Alles in huis",
    tooLate &&
      `${tooLate.parts.map(({ product }) => product.name).join(", ")} ontdooit niet meer op tijd`,
  ]
    .filter(Boolean)
    .join(" · ");
}

function MealForm({ meal, start, cookbook }: MealFormProps) {
  const { state, sync, showToast, navigate, back } = useShell();
  const [id] = useState(() => meal?.id ?? newId());
  const [baseRev] = useState(meal?.rev ?? 0);
  const [day, setDay] = useState(start.date ?? meal?.date ?? today());
  const [slot, setSlot] = useState<Slot>(() => {
    const given = cookbook.recipes.find((row) => row.id === start.recipe);
    const kinds = SLOTS.filter((row) => given && kindsOf(given).includes(row));
    return (
      start.slot ?? meal?.slot ?? (kinds.includes("dinner") ? "dinner" : (kinds[0] ?? "dinner"))
    );
  });
  const [dish, setDish] = useState<Dish | null>(() => {
    const recipe =
      cookbook.recipes.find((row) => row.id === start.variant) ??
      cookbook.recipes.find((row) => row.id === start.recipe);
    return recipe
      ? { recipe_id: recipe.id, name: recipe.name }
      : meal
        ? { recipe_id: meal.recipe_id, name: meal.name, leftover: meal.leftover }
        : null;
  });
  // What a meal without a recipe needs.
  const [products, setProducts] = useState(() => ({
    lines: toLines(meal?.ingredients ?? [], cookbook),
    adding: emptyLine(),
  }));
  const known: Known = { products: cookbook.products, recipes: [], servings: "" };
  const typedProducts =
    dish?.recipe_id === null && !dish.leftover
      ? toIngredients([...products.lines, ...readAdding(products.adding, known)], known)
      : { ingredients: [], new_products: [] };
  const [sauces, setSauces] = useState(() =>
    // One that was removed in the meantime cannot be saved again.
    (start.sauces ?? meal?.sauces ?? []).filter((key) =>
      cookbook.recipes.some((row) => row.id === key),
    ),
  );
  const [count, setCount] = useState<number | null>(start.servings ?? meal?.servings ?? null);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const recipe = cookbook.recipes.find((row) => row.id === dish?.recipe_id);
  const household = cookbook.settings[0]?.servings ?? null;
  // Until that is set: the number of people at the table changes less than the recipe.
  const latest = cookbook.meals
    .filter((row) => row.recipe_id)
    .reduce<Meal | null>((last, row) => (last && last.rev > row.rev ? last : row), null);
  const usual = household ?? latest?.servings;
  // What the other meals leave of what is ready to eat.
  const ready = useMemo(() => readyToEat(cookbook, id), [cookbook, id]);
  const chosenReady = dish?.leftover
    ? ready.find((row) => sameName(row.name, dish.name))
    : undefined;
  const portions =
    count ??
    (chosenReady?.amount
      ? Math.max(1, Math.min(usual ?? 2, Math.floor(chosenReady.amount)))
      : (usual ?? recipe?.servings ?? 2));

  // Tell right away when something has to come out of the freezer, or cannot in time.
  const draft: Meal | null =
    dish && day
      ? {
          ...dish,
          id,
          date: day,
          slot,
          servings: portions,
          ingredients: typeof typedProducts === "string" ? [] : typedProducts.ingredients,
          sauces,
          listed: false,
          cooked: meal?.cooked ?? false,
          removed: false,
          rev: 0,
        }
      : null;
  const thaw =
    draft &&
    findThaws({
      ...cookbook,
      meals: [...cookbook.meals.filter((row) => row.id !== id), draft],
    }).find((row) => row.meal.id === id);

  const typed = search.trim();
  const hasDish = dish !== null;
  const suggestions = useMemo(
    () =>
      hasDish || !cookbook.stock.some((lot) => lot.product_id)
        ? []
        : suggest(
            cookbook,
            { id, date: day || today(), slot },
            (row) => count ?? usual ?? row.servings,
          ),
    [hasDish, cookbook, id, day, slot, count, usual],
  );
  const [allShown, setAllShown] = useState(false);
  const [otherKinds, setOtherKinds] = useState(false);
  const mains = mainRecipes(cookbook.recipes);
  const fitting = mains.filter((row) => isFor(row, slot, cookbook.recipes));
  // Whoever searches knows what they want, also when it is meant for another meal.
  const found = typed
    ? cookbook.recipes.filter((row) =>
        row.name.toLocaleLowerCase("nl").includes(typed.toLocaleLowerCase("nl")),
      )
    : otherKinds
      ? mains
      : fitting;

  const shownReady = ready.filter((row) =>
    row.name.toLocaleLowerCase("nl").includes(typed.toLocaleLowerCase("nl")),
  );

  const choose = ({ id: recipe_id, name }: Recipe) => {
    setDish({ recipe_id, name, leftover: false });
    setProblem(null);
  };

  const makeVariant = (source: Recipe) => {
    const variant = newId();
    // Come back to what was filled in here.
    navigate(
      {
        page: "edit-meal",
        id: meal?.id,
        date: day || undefined,
        slot,
        sauces,
        servings: count ?? undefined,
        recipe: source.id,
        variant,
      },
      true,
    );
    navigate({ page: "edit-recipe", copy: source.id, new_id: variant });
  };

  const send = async (request: CookbookRequest): Promise<boolean> => {
    setBusy(true);
    try {
      await sync.request(request);
      return true;
    } catch (err) {
      const { code } = err as { code: string };
      setProblem(
        code === "conflict"
          ? "Deze maaltijd is intussen door iemand anders gewijzigd. Ga terug en open hem opnieuw."
          : requestProblem(code),
      );
      setBusy(false);
      return false;
    }
  };

  const save = async () => {
    // A name that was typed but not chosen counts as well.
    const chosen = dish ?? (typed ? { recipe_id: null, name: typed, leftover: false } : null);
    if (!chosen) {
      setProblem("Kies een recept, of typ wat jullie gaan eten.");
      return;
    }
    if (!day) {
      setProblem("Kies een dag.");
      return;
    }
    if (typeof typedProducts === "string") {
      setProblem(typedProducts);
      return;
    }
    const values = {
      ...chosen,
      date: day,
      slot,
      servings: portions,
      ingredients: typedProducts.ingredients.map(({ part_id: _, ...line }) => line),
      sauces,
    };
    const request: CookbookRequest = {
      type: "kookhulp/meal/save",
      key: id,
      base_rev: baseRev,
      meal: values,
      new_products: typedProducts.new_products,
    };
    if (await send(request)) {
      back();
      const amounts = (lines: Pick<Ingredient, "product_id" | "amount" | "unit">[]) =>
        lines.map(({ product_id, amount, unit }) => [product_id, amount, unit]).join();
      if (
        meal?.listed &&
        (values.recipe_id !== meal.recipe_id ||
          ((values.recipe_id || sauces.length > 0) && portions !== meal.servings) ||
          [...sauces].sort().join() !== [...(meal.sauces ?? [])].sort().join() ||
          amounts(values.ingredients) !== amounts(meal.ingredients ?? []))
      ) {
        showToast({ text: "De boodschappenlijst is niet aangepast. Kijk die zelf na." });
      } else if (!meal && start.recipe) {
        showToast({ text: `${chosen.name} staat op ${shortDay(day)}.` });
      }
    }
  };

  const remove = async (removed: Meal) => {
    const type = "kookhulp/meal/set_removed";
    if (await send({ type, key: removed.id, removed: true })) {
      back();
      showToast({
        text: removed.listed
          ? `${removed.name} verwijderd. De boodschappen staan nog op de lijst.`
          : `${removed.name} verwijderd.`,
        undo: () => {
          sync
            .request({ type, key: removed.id, removed: false })
            .catch((err: { code: string }) => showToast({ text: requestProblem(err.code) }));
        },
      });
    }
  };

  const makeUsual = () => {
    sync.request({ type: "kookhulp/settings/save", servings: portions }).then(
      () => showToast({ text: `Een nieuwe maaltijd begint voortaan met ${servings(portions)}.` }),
      (err: { code: string }) => showToast({ text: requestProblem(err.code) }),
    );
  };
  const servingsField = (
    <div className="servings">
      <Stepper value={portions} onChange={setCount} />
      {household === portions ? (
        <span className="hint">Jullie standaard</span>
      ) : (
        <button type="button" className="text" onClick={makeUsual}>
          Maak dit de standaard
        </button>
      )}
    </div>
  );

  return (
    <div className="page">
      <Header title={meal ? "Maaltijd wijzigen" : "Maaltijd plannen"} withBack>
        <SaveButton busy={busy} onClick={() => void save()} />
      </Header>
      <main>
        {problem && (
          <p className="notice warning" role="alert">
            {problem}
          </p>
        )}
        {state.status !== "online" && !problem && (
          <p className="notice">
            Zonder verbinding kun je de planning bekijken, maar niet wijzigen.
          </p>
        )}
        <Field label="Dag">
          {(field) => (
            <input
              id={field}
              type="date"
              value={day}
              onChange={(event) => setDay(event.target.value)}
            />
          )}
        </Field>
        <div className="field">
          <strong>Maaltijd</strong>
          <div className="chips" role="group" aria-label="Maaltijd">
            {SLOTS.map((value) => (
              <button
                key={value}
                type="button"
                className="chip"
                aria-pressed={value === slot}
                onClick={() => {
                  setSlot(value);
                  setAllShown(false);
                }}
              >
                {SLOT_NAMES[value]}
              </button>
            ))}
          </div>
        </div>

        {dish ? (
          <>
            <div className="notice row chosen-dish">
              <strong>{recipe?.name ?? dish.name}</strong>
              <button
                type="button"
                className="text"
                onClick={() => {
                  setDish(null);
                  setSauces([]);
                }}
              >
                Iets anders
              </button>
            </div>
            {recipe && (
              <div className="chips" role="group" aria-label="Varianten">
                {familyOf(recipe, cookbook.recipes).map((row, _, family) =>
                  family.length > 1 ? (
                    <button
                      key={row.id}
                      type="button"
                      className="chip"
                      aria-pressed={row.id === recipe.id}
                      onClick={() => choose(row)}
                    >
                      {row.name}
                    </button>
                  ) : null,
                )}
                <button type="button" className="chip" onClick={() => makeVariant(recipe)}>
                  Variant maken
                </button>
              </div>
            )}
            {dish.recipe_id || dish.leftover ? (
              <>
                {servingsField}
                {dish.leftover && (
                  <p className={chosenReady ? "hint" : "hint urgent"}>
                    {chosenReady
                      ? readyText(chosenReady)
                      : "Hier is niets meer van over voor deze maaltijd."}
                  </p>
                )}
              </>
            ) : (
              <>
                <h2 className="spaced">Wat gebruik je ervoor?</h2>
                <p className="hint">
                  Mag leeg blijven. Met producten erbij tellen de voorraad, de boodschappen en het
                  ontdooien mee.
                </p>
                <IngredientFields
                  {...products}
                  known={known}
                  simple
                  onChange={(values) => {
                    setProducts({ ...products, ...values });
                    setProblem(null);
                  }}
                />
              </>
            )}
            <ChooseSauces dish={recipe} cookbook={cookbook} chosen={sauces} onChange={setSauces} />
            {!dish.recipe_id && !dish.leftover && sauces.length > 0 && servingsField}
            {thaw && (
              <p className={thaw.latest <= new Date() ? "notice warning" : "notice"} role="status">
                {thaw.latest <= new Date()
                  ? `${thawNames(thaw)} ligt in de vriezer en ${thawDeadline(thaw)}. Kies iets anders of ontdooi het sneller.`
                  : `Haal ${thawNames(thaw)} uit de vriezer, ${thawDeadline(thaw)}. Je krijgt daar een melding van.`}
              </p>
            )}
            {[...new Set(thaw?.parts.map(({ product }) => product))]
              .filter((product) => product.thaw_hours === null)
              .map((product) => (
                <ThawTime key={product.id} product={product} />
              ))}
          </>
        ) : (
          <>
            <Field label="Wat eten jullie?">
              {(field) => (
                <input
                  id={field}
                  type="search"
                  placeholder="Zoek een recept of typ iets anders"
                  value={search}
                  maxLength={200}
                  autoComplete="off"
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setProblem(null);
                  }}
                />
              )}
            </Field>
            {shownReady.length > 0 && (
              <>
                <h2 className="spaced">Restjes en kant-en-klaar</h2>
                <ul className="choices" aria-label="Restjes en kant-en-klaar">
                  {shownReady.map((row) => (
                    <li key={row.name}>
                      <button
                        type="button"
                        className="toggle"
                        onClick={() => {
                          setDish({ recipe_id: null, name: row.name, leftover: true });
                          setProblem(null);
                        }}
                      >
                        <span className="label">
                          <span className="product">{row.name}</span>
                          <span
                            className={
                              row.best_before && row.best_before < (day || today())
                                ? "person urgent"
                                : "person"
                            }
                          >
                            {readyText(row)}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {!typed && suggestions.length > 0 && (
              <>
                <h2 className="spaced">{SLOT_NAMES[slot]} met wat er in huis is</h2>
                <ul className="choices" aria-label="Suggesties">
                  {suggestions.slice(0, allShown ? undefined : SUGGESTIONS).map((suggestion) => (
                    <li key={suggestion.recipe.id}>
                      <button
                        type="button"
                        className="toggle"
                        onClick={() => choose(suggestion.recipe)}
                      >
                        <span className="label">
                          <span className="product">{suggestion.recipe.name}</span>
                          <span className="person">{suggestionText(suggestion)}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
                {!allShown && suggestions.length > SUGGESTIONS && (
                  <button type="button" className="text" onClick={() => setAllShown(true)}>
                    Meer suggesties
                  </button>
                )}
              </>
            )}
            {!typed && mains.length > 0 && (
              <h2 className="spaced">
                {otherKinds
                  ? "Alle recepten"
                  : `Recepten voor ${SLOT_NAMES[slot].toLocaleLowerCase("nl")}`}
              </h2>
            )}
            {!typed && !otherKinds && mains.length > 0 && fitting.length === 0 && (
              <p className="hint">Die zijn er nog niet. Bij een recept kies je waarvoor het is.</p>
            )}
            <ul className="choices" aria-label="Recepten">
              {typed && (
                <li>
                  <button
                    type="button"
                    className="toggle"
                    onClick={() => setDish({ recipe_id: null, name: typed, leftover: false })}
                  >
                    <span className="label">
                      <span className="product">“{typed}”</span>
                      <span className="person">Zonder recept, met losse producten</span>
                    </span>
                  </button>
                </li>
              )}
              {found.map((row) => (
                <li key={row.id}>
                  <button
                    type="button"
                    className="toggle"
                    onClick={() =>
                      choose(
                        row.variant_of ? row : usualVariant(row, cookbook.recipes, cookbook.meals),
                      )
                    }
                  >
                    <span className="label">
                      <span className="product">{row.name}</span>
                      {row.minutes && <span className="person">{row.minutes} min</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {!typed && !otherKinds && fitting.length < mains.length && (
              <button type="button" className="text" onClick={() => setOtherKinds(true)}>
                Alle recepten tonen
              </button>
            )}
          </>
        )}

        {meal && (
          <p className="spaced">
            <button
              type="button"
              className="text danger"
              disabled={busy || state.status !== "online"}
              onClick={() => void remove(meal)}
            >
              Uit de planning halen
            </button>
          </p>
        )}
      </main>
    </div>
  );
}

/** One line that can go to the shopping list. */
interface Proposal {
  key: string;
  product: Product;
  /** How much for which meals. */
  needed?: string;
  /** When it is not that long ago. */
  listedOn?: string;
  purchase: Purchase;
  checked: boolean;
}

const byProduct = (needs: Need[]) => new Map(needs.map((need) => [need.product.id, need]));

const inStock = (lots: Lot[], product: Product) =>
  totalOf(lots) === null ? "in huis" : `${formatTotal(lots, product)} in huis`;

export function MakeList() {
  const { state } = useShell();
  return state.cookbook ? (
    <ListForm cookbook={state.cookbook} />
  ) : (
    <>
      <Header title="Lijst maken" withBack />
      <main>
        <NoData />
      </main>
    </>
  );
}

function ListForm({ cookbook }: { cookbook: CookbookRows }) {
  const { state, sync, showToast, navigate } = useShell();
  const [skipped, setSkipped] = useState<string[]>([]);
  const [changes, setChanges] = useState<Record<string, Partial<Proposal>>>({});
  // Products of which someone has looked how much there is.
  const [looked, setLooked] = useState<string[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const open = cookbook.meals.filter((meal) => hasProducts(meal) && isToShop(meal));
  const meals = open.filter((meal) => !skipped.includes(meal.id));
  const products = byId(cookbook.products);

  const apply = (proposal: Proposal): Proposal => ({ ...proposal, ...changes[proposal.key] });
  const recipes = byId(cookbook.recipes);
  // What is in the house is first of all for meals that are on the list already.
  const reserved = cookbook.meals.filter(
    (meal) => meal.listed && !meal.cooked && meal.date >= today(),
  );
  const allocated = allocateInOrder(
    [...reserved, ...[...meals].sort(byMoment)],
    cookbook.recipes,
    cookbook.products,
    cookbook.stock,
  );
  const inHouse = (product: Product) =>
    cookbook.stock.filter((lot) => lot.product_id === product.id);
  const isListed = (product: Product) =>
    findItem(state.items, product.name, product)?.checked === false;
  const planned = new Set(collectNeeds(meals, recipes, products).map((need) => need.product.id));
  const doubts = findDoubts(allocated, cookbook.stock).filter(
    ({ product }) => planned.has(product.id) && !looked.includes(product.id) && !isListed(product),
  );
  const missing = byProduct(collectNeeds(meals, recipes, products, allocated));
  const forMeals = collectNeeds(meals, recipes, products)
    .map((need) => {
      const short = missing.get(need.product.id);
      const substitutes = new Set(
        meals.flatMap(({ id }) =>
          allocated
            .get(id)!
            .flatMap((line) =>
              line.product.id === need.product.id
                ? line.takes.flatMap(({ lot }) =>
                    lot.product_id === need.product.id ? [] : products.get(lot.product_id!)!.name,
                  )
                : [],
            ),
        ),
      );
      const own = inHouse(need.product);
      return apply({
        key: `meal:${need.product.id}`,
        product: need.product,
        needed: [
          [formatNeed(need), `voor ${need.meals.join(", ")}`].filter(Boolean).join(" "),
          own.length > 0 && inStock(own, need.product),
          substitutes.size > 0 && `kan met ${[...substitutes].join(", ")}`,
        ]
          .filter(Boolean)
          .join(" · "),
        purchase: suggestPurchase(short?.likely ? short : need),
        checked: short?.likely ?? false,
      });
    })
    .sort((a, b) => a.product.name.localeCompare(b.product.name, "nl"));
  const weekly = cookbook.weekly
    .flatMap((row) => {
      const product = products.get(row.product_id);
      // A day early is still for a new week.
      const recent = row.listed_on !== null && daysBetween(row.listed_on, today()) < 6;
      return product
        ? apply({
            key: `weekly:${row.id}`,
            product,
            needed: inHouse(product).length ? inStock(inHouse(product), product) : undefined,
            listedOn: recent ? row.listed_on! : undefined,
            purchase: pick(row),
            checked: !recent,
          })
        : [];
    })
    .sort((a, b) => a.product.name.localeCompare(b.product.name, "nl"));
  // Someone left this out before, or bought too little.
  const late = stillToBuy(reserved, allocated, cookbook, state.items)
    .filter(({ product }) => !planned.has(product.id))
    .map((need) =>
      apply({
        key: `late:${need.product.id}`,
        product: need.product,
        needed: [formatNeed(need), `voor ${need.meals.join(", ")}`].filter(Boolean).join(" "),
        purchase: suggestPurchase(need),
        checked: false,
      }),
    );
  const chosen = [...forMeals, ...late, ...weekly].filter((proposal) => proposal.checked);

  const change = (key: string, values: Partial<Proposal>) =>
    setChanges({ ...changes, [key]: { ...changes[key], ...values } });

  const save = async () => {
    setBusy(true);
    setProblem(null);
    try {
      // First this: it is refused if the other phone was just ahead of us.
      await sync.request({
        type: "kookhulp/planning/set_listed",
        date: today(),
        meals: meals.map((meal) => meal.id),
        weekly: chosen.flatMap(({ key }) => (key.startsWith("weekly:") ? key.slice(7) : [])),
      });
    } catch (err) {
      const { code } = err as { code: string };
      setProblem(
        code === "conflict"
          ? "Een van deze maaltijden is net al op de lijst gezet. Kijk de lijst nog eens na."
          : requestProblem(code),
      );
      setBusy(false);
      return;
    }
    chosen.forEach(({ product, purchase }) => addToList(sync, product, purchase));
    navigate({ page: "shopping" }, true);
    showToast({
      text:
        chosen.length === 1 ? "1 product op de lijst." : `${chosen.length} producten op de lijst.`,
    });
  };

  const row = (proposal: Proposal) => {
    const { key, product, purchase, checked } = proposal;
    const onList = findItem(state.items, product.name, product);
    const details = [
      proposal.needed,
      onList && !onList.checked
        ? `staat al op de lijst${onList.quantity && `: ${onList.quantity}`}`
        : proposal.listedOn && `al op de lijst gezet op ${shortDay(proposal.listedOn)}`,
    ].filter(Boolean);
    return editing === key ? (
      <EditPurchase
        key={key}
        products={cookbook.products}
        name={product.name}
        fixedName
        purchase={purchase}
        onSave={(_, changed) => {
          change(key, { purchase: changed, checked: true });
          setEditing(null);
        }}
        onCancel={() => setEditing(null)}
      />
    ) : (
      <li key={key}>
        <button
          type="button"
          role="checkbox"
          aria-checked={checked}
          className={checked ? "toggle ticked" : "toggle"}
          onClick={() => change(key, { checked: !checked })}
        >
          <span className="box">{checked && <Icon path={icons.check} />}</span>
          <span className="label">
            <span className="product">{product.name}</span>
            {details.length > 0 && <span className="person">{details.join(" · ")}</span>}
          </span>
          {purchase.quantity && <span className="amount">{purchase.quantity}</span>}
        </button>
        <button
          type="button"
          className="icon"
          aria-label={`${product.name} aanpassen`}
          onClick={() => setEditing(key)}
        >
          <Icon path={icons.edit} />
        </button>
      </li>
    );
  };

  const nothing = open.length === 0 && late.length === 0 && weekly.length === 0;
  return (
    <div className="page">
      <Header title="Lijst maken" withBack>
        <button
          type="button"
          className="primary"
          disabled={busy || (chosen.length === 0 && meals.length === 0)}
          onClick={() => void save()}
        >
          Op de lijst
        </button>
      </Header>
      <main>
        {problem && (
          <p className="notice warning" role="alert">
            {problem}
          </p>
        )}
        {state.status !== "online" && !problem && (
          <p className="notice">Dit kan pas als er weer verbinding is.</p>
        )}
        {nothing ? (
          <p className="empty">
            Alles wat gepland is, staat al op de lijst. Plan eerst een recept of stel in wat jullie
            elke week kopen.
          </p>
        ) : (
          <p className="hint">
            Wat volgens de voorraad genoeg in huis is, staat uit. Pas aan wat niet klopt.
          </p>
        )}
        {open.length > 0 && (
          <div className="chips" role="group" aria-label="Maaltijden">
            {open.map((meal) => {
              const included = !skipped.includes(meal.id);
              return (
                <button
                  key={meal.id}
                  type="button"
                  className="chip"
                  aria-pressed={included}
                  onClick={() =>
                    setSkipped(
                      included ? [...skipped, meal.id] : skipped.filter((id) => id !== meal.id),
                    )
                  }
                >
                  {shortDay(meal.date)}: {recipeOf(meal, cookbook)?.name ?? meal.name}
                </button>
              );
            })}
          </div>
        )}
        {doubts.length > 0 && (
          <section>
            <h2 className="spaced">Even controleren</h2>
            <p className="hint">
              Hier is maar net genoeg van en het aantal is een schatting. Kijk of het klopt.
            </p>
            <ul>
              {doubts.map((doubt) => {
                const { id } = doubt.product;
                const done = () => setLooked([...looked, id]);
                return (
                  <DoubtRow
                    key={id}
                    doubt={doubt}
                    meals={[
                      ...new Set(
                        cookbook.meals
                          .filter((meal) => doubt.meals.includes(meal.id))
                          .sort(byMoment)
                          .map((meal) => recipeOf(meal, cookbook)?.name ?? meal.name),
                      ),
                    ]}
                    onOk={done}
                    onAmount={(total) => {
                      changesToTotal(doubt.lots, total).forEach((op) => sync.change(op));
                      done();
                    }}
                    onBuy={() => {
                      change(`meal:${id}`, { checked: true });
                      done();
                    }}
                  />
                );
              })}
            </ul>
          </section>
        )}
        {forMeals.length > 0 && (
          <section>
            <h2 className="spaced">Voor de maaltijden</h2>
            <ul>
              {forMeals
                .filter(({ product }) => !doubts.some((doubt) => doubt.product.id === product.id))
                .map(row)}
            </ul>
          </section>
        )}
        {late.length > 0 && (
          <section>
            <h2 className="spaced">Nog niet in huis</h2>
            <p className="hint">
              Deze maaltijden zijn al op de lijst gezet, maar dit staat er niet op.
            </p>
            <ul>{late.map(row)}</ul>
          </section>
        )}
        {weekly.length > 0 && (
          <section>
            <h2 className="spaced">Elke week</h2>
            <ul>{weekly.map(row)}</ul>
          </section>
        )}
      </main>
    </div>
  );
}
