import { useEffect, useRef, useState } from "react";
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
  type CookbookRequest,
  type CookbookRows,
  findProduct,
  newId,
  type NewProduct,
  type Recipe,
  sameName,
} from "./model";
import { requestProblem } from "./Recipes";
import { Header, Icon, icons, NoData, useShell } from "./shell";

/** An ingredient as typed: the product is looked up when saving. */
interface Line {
  key: string;
  amount: string;
  unit: string;
  name: string;
  note: string;
  optional: boolean;
}

/** Kept on the phone while typing, so an interruption costs nothing. */
interface Draft {
  id: string;
  base_rev: number;
  name: string;
  servings: string;
  minutes: string;
  method: string;
  source: string;
  lines: Line[];
  /** What is in the field for a new ingredient. */
  adding: string;
}

function startDraft(recipe: Recipe | undefined, cookbook: CookbookRows): Draft {
  return {
    id: recipe?.id ?? newId(),
    base_rev: recipe?.rev ?? 0,
    name: recipe?.name ?? "",
    servings: String(recipe?.servings ?? 4),
    minutes: recipe?.minutes ? String(recipe.minutes) : "",
    method: recipe?.method ?? "",
    source: recipe?.source ?? "",
    lines: (recipe?.ingredients ?? []).map((line) => ({
      key: newId(),
      amount: line.amount === null ? "" : formatExact(line.amount),
      unit: line.unit,
      name: cookbook.products.find((product) => product.id === line.product_id)?.name ?? "",
      note: line.note,
      optional: line.optional,
    })),
    adding: "",
  };
}

const ownUnits = (cookbook: CookbookRows) =>
  cookbook.products.flatMap((product) => product.units.map((unit) => unit.name));

function readLines(text: string, cookbook: CookbookRows): Line[] {
  return text.split("\n").flatMap((row) => {
    const line = parseLine(row, ownUnits(cookbook));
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

const wholeNumber = (text: string, max: number) => {
  const value = Number(text.trim());
  return Number.isInteger(value) && value >= 1 && value <= max ? value : null;
};

/** Returns the message for the server, or what is wrong. */
function toRequest(draft: Draft, cookbook: CookbookRows): CookbookRequest | string {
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
    let product: NewProduct | undefined =
      findProduct(cookbook.products, line.name) ??
      newProducts.find((other) => sameName(other.name, line.name));
    if (!product) {
      product = { id: newId(), name: line.name.trim(), unit: baseUnitFor(line.unit) };
      newProducts.push(product);
    }
    ingredients.push({
      product_id: product.id,
      amount,
      unit: amount === null ? "" : line.unit,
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
      servings,
      minutes,
      method: draft.method.trim(),
      source: draft.source.trim(),
      ingredients,
    },
    new_products: newProducts,
  };
}

export function EditRecipe({ id }: { id?: string }) {
  const { state, sync } = useShell();
  const draftKey = `recipe:${id ?? "new"}`;
  const [saved, setSaved] = useState<{ draft?: Draft } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const title = id ? "Recept wijzigen" : "Nieuw recept";

  useEffect(() => {
    let active = true;
    sync.storage
      .loadDraft<Draft>(draftKey)
      .catch(() => undefined)
      .then((draft) => active && setSaved({ draft }));
    return () => {
      active = false;
    };
  }, [sync, draftKey]);

  const recipe = state.cookbook?.recipes.find((row) => row.id === id);
  const missing = id && !recipe && !saved?.draft;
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
  return (
    <RecipeForm
      key={attempt}
      title={title}
      initial={saved.draft ?? startDraft(recipe, state.cookbook)}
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
  saveDraft: (draft: Draft | null) => void;
  onRestart: () => void;
}

function RecipeForm({ title, initial, resumed, saveDraft, onRestart }: RecipeFormProps) {
  const { state, sync, navigate, back } = useShell();
  const cookbook = state.cookbook!;
  const [draft, setDraft] = useState(initial);
  const [touched, setTouched] = useState(resumed);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);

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
      lines: [...draft.lines, ...readLines(draft.adding, cookbook)],
      adding: "",
      ...(asNew && { id: newId(), base_rev: 0 }),
    };
    const request = toRequest(complete, cookbook);
    if (typeof request === "string") {
      setProblem(request);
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
          code === "offline"
            ? "Geen verbinding met de server. Wat je hebt ingevuld blijft op deze telefoon staan."
            : requestProblem(code),
        );
      }
      return;
    }
    saveDraft(null);
    if (initial.base_rev && !asNew) {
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
                  cookbook={cookbook}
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
                  cookbook={cookbook}
                  onEdit={() => setEditing(line.key)}
                />
              ),
            )}
          </ul>
        )}
        <AddLine
          text={draft.adding}
          cookbook={cookbook}
          onChange={(adding) => change({ adding })}
          onAdd={(lines) => change({ lines: [...draft.lines, ...lines], adding: "" })}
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

interface AddLineProps {
  text: string;
  cookbook: CookbookRows;
  onChange: (text: string) => void;
  onAdd: (lines: Line[]) => void;
}

function AddLine({ text, cookbook, onChange, onAdd }: AddLineProps) {
  const input = useRef<HTMLInputElement>(null);
  const [typed] = readLines(text, cookbook);

  const add = (lines: Line[]) => {
    if (lines.length) {
      onAdd(lines);
    }
    input.current?.focus();
  };

  return (
    <div className="add-line">
      <form
        className="fields"
        onSubmit={(event) => {
          event.preventDefault();
          add(readLines(text, cookbook));
        }}
      >
        <input
          ref={input}
          className="name"
          aria-label="Ingrediënt toevoegen"
          placeholder="Bijvoorbeeld 500 g gehakt"
          value={text}
          enterKeyHint="done"
          autoComplete="off"
          onChange={(event) => onChange(event.target.value)}
          onPaste={(event) => {
            const pasted = event.clipboardData.getData("text");
            // An input would glue the lines of a copied recipe together.
            if (pasted.trim().includes("\n")) {
              event.preventDefault();
              add(readLines(`${text}${pasted}`, cookbook));
            }
          }}
        />
        <button type="submit" className="secondary" aria-label="Ingrediënt toevoegen">
          <Icon path={icons.add} />
        </button>
      </form>
      {typed && (
        <Suggestions
          products={suggest(cookbook.products, typed.name)}
          onPick={(product) => add([{ ...typed, name: product.name }])}
        />
      )}
      <p className="hint">Je kunt ook meer regels tegelijk plakken.</p>
    </div>
  );
}

interface LineProps {
  line: Line;
  cookbook: CookbookRows;
}

function LineRow({ line, cookbook, onEdit }: LineProps & { onEdit: () => void }) {
  const product = findProduct(cookbook.products, line.name);
  const amount = parseAmount(line.amount);
  const details = [
    line.note,
    line.optional && "mag je weglaten",
    !product && "nieuw product",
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
          {amount === null ? line.amount : formatAmount(amount, line.unit)}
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

interface EditLineProps extends LineProps {
  onChange: (values: Partial<Line>) => void;
  onRemove: () => void;
  onDone: () => void;
}

function EditLine({ line, cookbook, onChange, onRemove, onDone }: EditLineProps) {
  const product = findProduct(cookbook.products, line.name);
  const units = new Set([
    ...(product?.units.map((unit) => unit.name) ?? []),
    ...UNIT_NAMES,
    ...(line.unit ? [line.unit] : []),
  ]);
  return (
    <li className="editing">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onDone();
        }}
      >
        <div className="fields">
          <input
            className="quantity"
            aria-label="Hoeveelheid"
            placeholder="Aantal"
            inputMode="decimal"
            value={line.amount}
            maxLength={20}
            onChange={(event) =>
              onChange({ amount: event.target.value, unit: line.unit || "stuks" })
            }
          />
          <select
            aria-label="Eenheid"
            value={line.unit || "stuks"}
            onChange={(event) => onChange({ unit: event.target.value })}
          >
            {[...units].map((unit) => (
              <option key={unit}>{unit}</option>
            ))}
          </select>
        </div>
        <input
          className="wide"
          aria-label="Product"
          placeholder="Product"
          value={line.name}
          maxLength={200}
          autoComplete="off"
          onChange={(event) => onChange({ name: event.target.value })}
        />
        {!product && (
          <Suggestions
            products={suggest(cookbook.products, line.name)}
            onPick={(other) => onChange({ name: other.name })}
          />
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
