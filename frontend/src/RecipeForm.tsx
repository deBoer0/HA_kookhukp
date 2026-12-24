import { type Ref, useEffect, useRef, useState } from "react";
import {
  baseUnitFor,
  formatAmount,
  formatExact,
  parseAmount,
  parseLine,
  UNIT_NAMES,
} from "./amounts";
import { Field, SaveButton, suggest, Suggestions } from "./fields";
import {
  byId,
  type CookbookRequest,
  type CookbookRows,
  findProduct,
  newId,
  type NewProduct,
  type Product,
  type Recipe,
  sameName,
} from "./model";
import { contains } from "./parts";
import { requestProblem, servings } from "./Recipes";
import { Header, Icon, icons, NoData, useShell } from "./shell";
import { mainIdOf } from "./variants";

/** An ingredient as typed: the product is looked up when saving. */
interface Line {
  key: string;
  amount: string;
  /** Empty when not chosen; see unitOf. */
  unit: string;
  name: string;
  /** When it is another recipe, that was chosen from the suggestions. */
  part_id?: string | null;
  note: string;
  optional: boolean;
}

/** What an ingredient can be. */
interface Known {
  products: Product[];
  /** Without this recipe itself and the ones that contain it. */
  recipes: Recipe[];
  /** For how many this recipe is, which is also what to expect of its parts. */
  servings: string;
}

/** Kept on the phone while typing, so an interruption costs nothing. */
interface Draft {
  id: string;
  base_rev: number;
  /** The main recipe, if this is a variant. */
  variant_of?: string | null;
  name: string;
  servings: string;
  minutes: string;
  method: string;
  source: string;
  lines: Line[];
  /** What is in the fields for a new ingredient. */
  adding: Line;
}

const emptyLine = (): Line => ({
  key: newId(),
  amount: "",
  unit: "",
  name: "",
  note: "",
  optional: false,
});

function startDraft(recipe: Recipe | undefined, cookbook: CookbookRows): Draft {
  return {
    id: recipe?.id ?? newId(),
    base_rev: recipe?.rev ?? 0,
    variant_of: recipe?.variant_of ?? null,
    name: recipe?.name ?? "",
    servings: String(recipe?.servings ?? 4),
    minutes: recipe?.minutes ? String(recipe.minutes) : "",
    method: recipe?.method ?? "",
    source: recipe?.source ?? "",
    lines: (recipe?.ingredients ?? []).map((line) => ({
      key: newId(),
      amount: line.amount === null ? "" : formatExact(line.amount),
      unit: line.unit,
      name:
        (line.part_id
          ? cookbook.recipes.find((other) => other.id === line.part_id)
          : cookbook.products.find((product) => product.id === line.product_id)
        )?.name ?? "",
      part_id: line.part_id,
      note: line.note,
      optional: line.optional,
    })),
    adding: emptyLine(),
  };
}

/** Start with all of the recipe, to change what is different. */
const startVariant = (source: Recipe, cookbook: CookbookRows): Draft => ({
  ...startDraft(source, cookbook),
  id: newId(),
  base_rev: 0,
  variant_of: mainIdOf(source),
});

/** Until version 0.4.0 a new ingredient was typed in one field. */
const upgradeDraft = (draft: Draft & { adding: Line | string }): Draft =>
  typeof draft.adding === "string"
    ? { ...draft, adding: { ...emptyLine(), name: draft.adding } }
    : draft;

/** The chosen unit, or the one in which the product is counted. */
const unitOf = (line: Line, known: Known) =>
  line.unit || (findProduct(known.products, line.name)?.unit ?? "stuks");

/**
 * The id of the recipe that this ingredient is. Only the name is enough as well, but not
 * with a unit: we do not know how many servings 500 g is.
 */
const partOf = (line: Line, known: Known): string | undefined =>
  line.part_id ??
  (line.unit || findProduct(known.products, line.name)
    ? undefined
    : known.recipes.find((recipe) => sameName(recipe.name, line.name))?.id);

const asPart = (line: Line, recipe: Pick<Recipe, "id" | "name">, known: Known): Line => ({
  ...line,
  part_id: recipe.id,
  name: recipe.name,
  // An amount in grams says nothing about the number of servings.
  amount: (!line.unit && line.amount.trim()) || known.servings,
  unit: "",
});

const ownUnits = (known: Known) =>
  known.products.flatMap((product) => product.units.map((unit) => unit.name));

function readLines(text: string, known: Known): Line[] {
  return text.split("\n").flatMap((row) => {
    const line = parseLine(row, ownUnits(known));
    return line
      ? {
          ...line,
          key: newId(),
          amount: line.amount === null ? "" : formatExact(line.amount),
          optional: false,
        }
      : [];
  });
}

/** What is in the fields for a new ingredient, if anything. */
function readAdding(line: Line, known: Known): Line[] {
  if (!line.amount.trim() && !line.name.trim() && !line.note.trim()) {
    return [];
  }
  const part = known.recipes.find((recipe) => recipe.id === partOf(line, known));
  if (part) {
    return [asPart(line, part, known)];
  }
  // Someone may type "500 g gehakt" as the name.
  if (!line.amount.trim() && !line.note.trim() && !findProduct(known.products, line.name)) {
    const [typed] = readLines(line.name, known);
    if (typed?.amount) {
      return [{ ...typed, unit: line.unit || typed.unit, optional: line.optional }];
    }
  }
  return [line];
}

const wholeNumber = (text: string, max: number) => {
  const value = Number(text.trim());
  return Number.isInteger(value) && value >= 1 && value <= max ? value : null;
};

/** Returns the message for the server, or what is wrong. */
function toRequest(draft: Draft, known: Known): CookbookRequest | string {
  if (!draft.name.trim()) {
    return "Geef het recept een naam.";
  }
  const servings = wholeNumber(draft.servings, 100);
  if (servings === null) {
    return "Vul bij porties een heel getal van 1 tot 100 in.";
  }
  const minutes = draft.minutes.trim() ? wholeNumber(draft.minutes, 10000) : null;
  if (draft.minutes.trim() && minutes === null) {
    return "Vul bij minuten een heel getal in, of laat het leeg.";
  }

  const newProducts: NewProduct[] = [];
  const ingredients: Recipe["ingredients"] = [];
  for (const line of draft.lines) {
    if (!line.name.trim()) {
      return "Er staat een ingrediënt zonder naam in. Vul die aan of haal het weg.";
    }
    const amount = line.amount.trim() ? parseAmount(line.amount) : null;
    if (line.amount.trim() && amount === null) {
      return `De hoeveelheid “${line.amount.trim()}” bij ${line.name} is geen getal.`;
    }
    const part_id = partOf(line, known);
    if (part_id) {
      ingredients.push({
        product_id: null,
        part_id,
        amount: amount ?? servings,
        unit: "",
        note: line.note.trim(),
        optional: line.optional,
      });
      continue;
    }
    let product: NewProduct | undefined =
      findProduct(known.products, line.name) ??
      newProducts.find((other) => sameName(other.name, line.name));
    if (!product) {
      product = { id: newId(), name: line.name.trim(), unit: baseUnitFor(unitOf(line, known)) };
      newProducts.push(product);
    }
    ingredients.push({
      product_id: product.id,
      part_id: null,
      amount,
      unit: amount === null ? "" : unitOf(line, known),
      note: line.note.trim(),
      optional: line.optional,
    });
  }
  return {
    type: "kookhulp/recipe/save",
    key: draft.id,
    base_rev: draft.base_rev,
    recipe: {
      name: draft.name.trim(),
      variant_of: draft.variant_of ?? null,
      servings,
      minutes,
      method: draft.method.trim(),
      source: draft.source.trim(),
      ingredients,
    },
    new_products: newProducts,
  };
}

interface EditRecipeProps {
  id?: string;
  /** Make a variant of this one. */
  copy?: string;
  /** The id for the variant, that the meal form is waiting for. */
  newId?: string;
}

export function EditRecipe({ id, copy, newId: variantId }: EditRecipeProps) {
  const { state, sync } = useShell();
  const draftKey = `recipe:${id ?? (copy ? `variant:${copy}` : "new")}`;
  const [saved, setSaved] = useState<{ draft?: Draft } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const title = id ? "Recept wijzigen" : copy ? "Variant maken" : "Nieuw recept";

  useEffect(() => {
    let active = true;
    sync.storage
      .loadDraft<Draft>(draftKey)
      .catch(() => undefined)
      .then((draft) => active && setSaved({ draft: draft && upgradeDraft(draft) }));
    return () => {
      active = false;
    };
  }, [sync, draftKey]);

  const recipe = state.cookbook?.recipes.find((row) => row.id === (id ?? copy));
  const missing = (id || copy) && !recipe && !saved?.draft;
  if (!state.cookbook || !saved || missing) {
    return (
      <>
        <Header title={title} withBack />
        <main>
          {!state.cookbook ? (
            <NoData />
          ) : (
            saved && <p className="empty">Dit recept is verwijderd.</p>
          )}
        </main>
      </>
    );
  }
  const draft =
    saved.draft ??
    (copy && recipe ? startVariant(recipe, state.cookbook) : startDraft(recipe, state.cookbook));
  return (
    <RecipeForm
      key={attempt}
      title={title}
      initial={variantId ? { ...draft, id: variantId } : draft}
      forMeal={variantId !== undefined}
      resumed={saved.draft !== undefined}
      saveDraft={(draft) => {
        sync.storage
          .saveDraft(draftKey, draft)
          .catch((err) => console.error("Kookhulp: draft not saved", err));
      }}
      onRestart={() => {
        setSaved({});
        setAttempt(attempt + 1);
      }}
    />
  );
}

interface RecipeFormProps {
  title: string;
  initial: Draft;
  resumed: boolean;
  /** Go back to the meal form after saving. */
  forMeal: boolean;
  saveDraft: (draft: Draft | null) => void;
  onRestart: () => void;
}

function RecipeForm(props: RecipeFormProps) {
  const { title, initial, resumed, forMeal, saveDraft, onRestart } = props;
  const { state, sync, navigate, back } = useShell();
  const cookbook = state.cookbook!;
  const [draft, setDraft] = useState(initial);
  const [touched, setTouched] = useState(resumed);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);

  const recipes = byId(cookbook.recipes);
  const main = recipes.get(draft.variant_of ?? "");
  const known: Known = {
    products: cookbook.products,
    recipes: cookbook.recipes.filter((recipe) => !contains(recipe, draft.id, recipes)),
    servings: draft.servings,
  };

  const change = (values: Partial<Draft>) => {
    const next = { ...draft, ...values };
    setDraft(next);
    setTouched(true);
    setProblem(null);
    saveDraft(next);
  };

  const discard = () => {
    saveDraft(null);
    onRestart();
  };

  const save = async (asNew = false) => {
    const complete: Draft = {
      ...draft,
      lines: [...draft.lines, ...readAdding(draft.adding, known)],
      adding: emptyLine(),
      ...(asNew && { id: newId(), base_rev: 0 }),
    };
    const request = toRequest(complete, known);
    if (typeof request === "string") {
      setProblem(request);
      return;
    }
    const sameAs = cookbook.recipes.some(
      (recipe) =>
        recipe.id !== complete.id &&
        mainIdOf(recipe) === complete.variant_of &&
        sameName(recipe.name, complete.name),
    );
    if (sameAs) {
      setProblem("Geef de variant een eigen naam, zodat je hem bij het inplannen herkent.");
      return;
    }
    change(complete);
    setConflict(false);
    setBusy(true);
    try {
      await sync.request(request);
    } catch (err) {
      const { code } = err as { code: string };
      setBusy(false);
      if (code === "conflict") {
        setConflict(true);
      } else {
        setProblem(
          code === "cycle"
            ? "Een recept kan niet in zichzelf zitten, ook niet via een ander recept."
            : code === "offline"
              ? "Geen verbinding met de server. Wat je hebt ingevuld blijft op deze telefoon staan."
              : requestProblem(code),
        );
      }
      return;
    }
    saveDraft(null);
    if (forMeal || (initial.base_rev && !asNew)) {
      back();
    } else {
      navigate({ page: "recipe", id: complete.id }, true);
    }
  };

  const setLine = (key: string, values: Partial<Line>) =>
    change({
      lines: draft.lines.map((line) => (line.key === key ? { ...line, ...values } : line)),
    });

  return (
    <div className="page">
      <Header title={title} withBack>
        <SaveButton busy={busy} onClick={() => void save()} />
      </Header>
      <main>
        {problem && (
          <p className="notice warning" role="alert">
            {problem}
          </p>
        )}
        {conflict && (
          <div className="notice warning" role="alert">
            <p>
              Dit recept is intussen door iemand anders gewijzigd of verwijderd. Jouw versie is niet
              opgeslagen.
            </p>
            <div className="actions">
              <button type="button" className="secondary" onClick={() => void save(true)}>
                Opslaan als nieuw recept
              </button>
              <button
                type="button"
                className="text danger"
                onClick={() => {
                  saveDraft(null);
                  back();
                }}
              >
                Mijn versie weggooien
              </button>
            </div>
          </div>
        )}
        {state.status !== "online" && !problem && (
          <p className="notice">
            Opslaan kan pas als er weer verbinding is. Wat je invult blijft op deze telefoon staan.
          </p>
        )}
        {resumed && touched && !conflict && (
          <div className="notice row">
            <span>Je was hier nog mee bezig.</span>
            <button type="button" className="text" onClick={discard}>
              Opnieuw beginnen
            </button>
          </div>
        )}

        {main && (
          <p className="notice">
            {initial.base_rev
              ? `Variant van ${main.name}.`
              : `Dit wordt een variant van ${main.name}. Geef hem een eigen naam en pas aan wat jullie anders doen. Het hoofdrecept blijft zoals het is.`}
          </p>
        )}

        <Field label="Naam">
          {(id) => (
            <input
              id={id}
              value={draft.name}
              maxLength={200}
              autoComplete="off"
              onChange={(event) => change({ name: event.target.value })}
            />
          )}
        </Field>
        <div className="fields">
          <Field label="Porties">
            {(id) => (
              <input
                id={id}
                inputMode="numeric"
                value={draft.servings}
                maxLength={3}
                onChange={(event) => change({ servings: event.target.value })}
              />
            )}
          </Field>
          <Field label="Minuten">
            {(id) => (
              <input
                id={id}
                inputMode="numeric"
                value={draft.minutes}
                maxLength={5}
                onChange={(event) => change({ minutes: event.target.value })}
              />
            )}
          </Field>
        </div>

        <h2 className="spaced">Ingrediënten</h2>
        {draft.lines.length > 0 && (
          <ul aria-label="Ingrediënten" className="ingredients">
            {draft.lines.map((line) =>
              editing === line.key ? (
                <EditLine
                  key={line.key}
                  line={line}
                  known={known}
                  onChange={(values) => setLine(line.key, values)}
                  onRemove={() =>
                    change({ lines: draft.lines.filter((other) => other.key !== line.key) })
                  }
                  onDone={() => setEditing(null)}
                />
              ) : (
                <LineRow
                  key={line.key}
                  line={line}
                  known={known}
                  onEdit={() => setEditing(line.key)}
                />
              ),
            )}
          </ul>
        )}
        <AddLine
          line={draft.adding}
          known={known}
          onChange={(values) => change({ adding: { ...draft.adding, ...values } })}
          onAdd={(lines) => change({ lines: [...draft.lines, ...lines], adding: emptyLine() })}
          onPaste={(lines) => change({ lines: [...draft.lines, ...lines] })}
        />

        <Field label="Bereiding" hint="Begin elke stap op een nieuwe regel.">
          {(id) => (
            <textarea
              id={id}
              rows={8}
              value={draft.method}
              maxLength={20000}
              onChange={(event) => change({ method: event.target.value })}
            />
          )}
        </Field>
        <Field label="Bron" hint="Bijvoorbeeld een website, kookboek of oma. Mag leeg blijven.">
          {(id) => (
            <input
              id={id}
              value={draft.source}
              maxLength={500}
              autoComplete="off"
              onChange={(event) => change({ source: event.target.value })}
            />
          )}
        </Field>
      </main>
    </div>
  );
}

interface AddLineProps extends LineProps {
  onChange: (values: Partial<Line>) => void;
  onAdd: (lines: Line[]) => void;
  /** Add these, and leave what is in the fields. */
  onPaste: (lines: Line[]) => void;
}

function AddLine({ line, known, onChange, onAdd, onPaste }: AddLineProps) {
  const amountInput = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);

  return (
    <form
      className="add-line"
      aria-label="Nieuw ingrediënt"
      onSubmit={(event) => {
        event.preventDefault();
        if (!line.name.trim()) {
          nameInput.current?.focus();
          return;
        }
        onAdd(readAdding(line, known));
        amountInput.current?.focus();
      }}
    >
      <LineFields
        line={line}
        known={known}
        onChange={onChange}
        amountInput={amountInput}
        nameInput={nameInput}
        onPasteLines={(text) => onPaste(readLines(text, known))}
      />
      <button type="submit" className="secondary">
        Ingrediënt toevoegen
      </button>
      <p className="hint">Je kunt bij Product ook een hele lijst plakken.</p>
    </form>
  );
}

interface LineProps {
  line: Line;
  known: Known;
}

function LineRow({ line, known, onEdit }: LineProps & { onEdit: () => void }) {
  const part = partOf(line, known);
  const product = part ? undefined : findProduct(known.products, line.name);
  const amount = parseAmount(line.amount || (part ? known.servings : ""));
  const details = [
    line.note,
    line.optional && "mag je weglaten",
    part ? "recept" : !product && "nieuw product",
    product && !sameName(product.name, line.name) && `wordt ${product.name}`,
  ].filter(Boolean);
  return (
    <li>
      <button
        type="button"
        className="toggle"
        aria-label={`${line.name || "Ingrediënt"} wijzigen`}
        onClick={onEdit}
      >
        <span className="measure">
          {amount === null
            ? line.amount
            : part
              ? servings(amount)
              : formatAmount(amount, unitOf(line, known))}
        </span>
        <span className="label">
          <span className="product">{line.name || "Zonder naam"}</span>
          {details.length > 0 && <span className="person">{details.join(" · ")}</span>}
        </span>
        <span className="icon">
          <Icon path={icons.edit} />
        </span>
      </button>
    </li>
  );
}

interface LineFieldsProps extends LineProps {
  onChange: (values: Partial<Line>) => void;
  amountInput?: Ref<HTMLInputElement>;
  nameInput?: Ref<HTMLInputElement>;
  onPasteLines?: (text: string) => void;
}

/** The fields of one ingredient, the same for a new one and an existing one. */
function LineFields(props: LineFieldsProps) {
  const { line, known, onChange, amountInput, nameInput, onPasteLines } = props;
  const part = partOf(line, known);
  const product = part ? undefined : findProduct(known.products, line.name);
  const unit = unitOf(line, known);
  const suggestedRecipes = suggest(known.recipes, line.name);
  const units = new Set([
    ...(product?.units.map((own) => own.name).filter(Boolean) ?? []),
    ...UNIT_NAMES,
    unit,
  ]);
  return (
    <>
      <div className="fields">
        <input
          ref={amountInput}
          className="quantity"
          aria-label="Hoeveelheid"
          placeholder={part ? known.servings : "Aantal"}
          inputMode="decimal"
          value={line.amount}
          maxLength={20}
          autoComplete="off"
          onChange={(event) => onChange({ amount: event.target.value })}
        />
        {part ? (
          <span className="fixed">porties</span>
        ) : (
          <select
            aria-label="Eenheid"
            value={unit}
            onChange={(event) => onChange({ unit: event.target.value })}
          >
            {[...units].map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        )}
      </div>
      <input
        ref={nameInput}
        className="wide"
        aria-label="Product"
        placeholder="Product of recept"
        value={line.name}
        maxLength={200}
        autoComplete="off"
        onChange={(event) => onChange({ name: event.target.value, part_id: null })}
        onPaste={(event) => {
          const pasted = event.clipboardData.getData("text");
          // An input would glue the lines of a copied recipe together.
          if (onPasteLines && pasted.trim().includes("\n")) {
            event.preventDefault();
            onPasteLines(pasted);
          }
        }}
      />
      {!product && !part && (
        <Suggestions
          products={suggest(known.products, line.name)}
          onPick={(other) => onChange({ name: other.name })}
        />
      )}
      {!part && suggestedRecipes.length > 0 && (
        <div className="chips" role="group" aria-label="Bekende recepten">
          {suggestedRecipes.map((recipe) => (
            <button
              key={recipe.id}
              type="button"
              className="chip"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onChange(asPart(line, recipe, known))}
            >
              Recept: {recipe.name}
            </button>
          ))}
        </div>
      )}
      <input
        className="wide"
        aria-label="Opmerking"
        placeholder="Opmerking, zoals: in blokjes"
        value={line.note}
        maxLength={200}
        autoComplete="off"
        onChange={(event) => onChange({ note: event.target.value })}
      />
      <label className="check">
        <input
          type="checkbox"
          checked={line.optional}
          onChange={(event) => onChange({ optional: event.target.checked })}
        />
        Mag je weglaten
      </label>
    </>
  );
}

interface EditLineProps extends LineProps {
  onChange: (values: Partial<Line>) => void;
  onRemove: () => void;
  onDone: () => void;
}

function EditLine({ line, known, onChange, onRemove, onDone }: EditLineProps) {
  return (
    <li className="editing">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onDone();
        }}
      >
        <LineFields line={line} known={known} onChange={onChange} />
        <div className="actions">
          <button type="button" className="text danger" onClick={onRemove}>
            Weghalen
          </button>
          <button type="submit" className="secondary">
            Klaar
          </button>
        </div>
      </form>
    </li>
  );
}
