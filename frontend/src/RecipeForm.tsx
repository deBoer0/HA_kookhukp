import { useEffect, useState } from "react";
import { Field, SaveButton } from "./fields";
import {
  emptyLine,
  IngredientFields,
  type Known,
  type Line,
  readAdding,
  toIngredients,
  toLines,
} from "./IngredientFields";
import {
  byId,
  type CookbookRequest,
  type CookbookRows,
  kindsOf,
  newId,
  type Recipe,
  sameName,
  type Kind,
  KIND_NAMES,
  KINDS,
  toggleKind,
} from "./model";
import { IMPORT_DRAFT } from "./ImportRecipe";
import { contains } from "./parts";
import { requestProblem } from "./Recipes";
import { Header, NoData, useShell } from "./shell";
import { LinkSauces, saucesFor } from "./Sauces";
import { mainIdOf } from "./variants";

/** Kept on the phone while typing, so an interruption costs nothing. */
export interface Draft {
  id: string;
  base_rev: number;
  /** The main recipe, if this is a variant. */
  variant_of?: string | null;
  /** Missing in a draft from before version 0.11.0. */
  kinds?: Kind[];
  /** Missing in a draft from before version 0.14.0. */
  sauces?: string[];
  name: string;
  servings: string;
  minutes: string;
  method: string;
  source: string;
  lines: Line[];
  /** What is in the fields for a new ingredient. */
  adding: Line;
  /** Where it comes from, if nobody typed it. */
  imported?: {
    /** Empty if it was pasted as text. */
    site: string;
    /** What the site says instead of a number of servings, such as 1 taart. */
    yields: string;
    /** What was on the list of ingredients, but is not food. */
    tools: string[];
  };
}

function startDraft(recipe: Recipe | undefined, cookbook: CookbookRows, kind?: Kind): Draft {
  return {
    id: recipe?.id ?? newId(),
    base_rev: recipe?.rev ?? 0,
    variant_of: recipe?.variant_of ?? null,
    sauces: recipe?.sauces ?? [],
    kinds: recipe ? kindsOf(recipe) : [kind ?? "dinner"],
    name: recipe?.name ?? "",
    servings: String(recipe?.servings ?? 4),
    minutes: recipe?.minutes ? String(recipe.minutes) : "",
    method: recipe?.method ?? "",
    source: recipe?.source ?? "",
    lines: toLines(recipe?.ingredients ?? [], cookbook),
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

const wholeNumber = (text: string, max: number) => {
  const value = Number(text.trim());
  return Number.isInteger(value) && value >= 1 && value <= max ? value : null;
};

/** Returns the message for the server, or what is wrong. */
function toRequest(draft: Draft, known: Known, sauces: Recipe[]): CookbookRequest | string {
  if (!draft.name.trim()) {
    return "Geef het recept een naam.";
  }
  const kinds = draft.kinds ?? ["dinner"];
  if (kinds.length === 0) {
    return "Kies wat voor recept het is, zoals avondeten of saus.";
  }
  const servings = wholeNumber(draft.servings, 100);
  if (servings === null) {
    return "Vul bij porties een heel getal van 1 tot 100 in.";
  }
  const minutes = draft.minutes.trim() ? wholeNumber(draft.minutes, 10000) : null;
  if (draft.minutes.trim() && minutes === null) {
    return "Vul bij minuten een heel getal in, of laat het leeg.";
  }

  const result = toIngredients(draft.lines, known);
  if (typeof result === "string") {
    return result;
  }
  return {
    type: "kookhulp/recipe/save",
    key: draft.id,
    base_rev: draft.base_rev,
    recipe: {
      name: draft.name.trim(),
      variant_of: draft.variant_of ?? null,
      kinds,
      // Not one that was removed in the meantime.
      sauces: kinds.includes("sauce")
        ? []
        : (draft.sauces ?? []).filter((id) => sauces.some((row) => row.id === id)),
      servings,
      minutes,
      method: draft.method.trim(),
      source: draft.source.trim(),
      ingredients: result.ingredients,
    },
    new_products: result.new_products,
  };
}

interface EditRecipeProps {
  id?: string;
  /** Make a variant of this one. */
  copy?: string;
  /** The id for the variant, that the meal form is waiting for. */
  newId?: string;
  /** What a new recipe is probably for. */
  kind?: Kind;
  /** It was read from a website, and waits as a draft. */
  imported?: boolean;
}

export function EditRecipe({ id, copy, newId: variantId, kind, imported }: EditRecipeProps) {
  const { state, sync, navigate } = useShell();
  const draftKey = imported ? IMPORT_DRAFT : `recipe:${id ?? (copy ? `variant:${copy}` : "new")}`;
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
    (copy && recipe
      ? startVariant(recipe, state.cookbook)
      : startDraft(recipe, state.cookbook, kind));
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
        if (imported) {
          navigate({ page: "import-recipe" }, true);
          return;
        }
        setSaved({});
        setAttempt(attempt + 1);
      }}
    />
  );
}

/** What to look at in a recipe that nobody typed. */
function Imported({ draft, onDiscard }: { draft: Draft; onDiscard: () => void }) {
  const { site, yields, tools } = draft.imported!;
  const checks = draft.lines.filter((line) => line.check).length;
  const missing = [
    !draft.name.trim() && "Vul de naam in.",
    !draft.servings.trim() &&
      (yields
        ? `Volgens de site is dit voor: ${yields}. Vul zelf in voor hoeveel porties dat is.`
        : "De site zegt niet voor hoeveel porties dit is. Vul dat zelf in."),
    checks > 0 &&
      (checks === 1
        ? "Kijk 1 ingrediënt even na; daar staat “controleren” bij."
        : `Kijk ${checks} ingrediënten even na; daar staat “controleren” bij.`),
    !draft.method.trim() && "De bereiding is niet gevonden. Vul die zelf aan, of laat hem leeg.",
  ].filter((text) => text !== false);
  return (
    <div className={missing.length ? "notice warning" : "notice"}>
      <p>
        {site ? `Overgenomen van ${site}.` : "Overgenomen uit de tekst."} Kijk na of het klopt en sla het dan op.
      </p>
      {missing.map((text) => (
        <p key={text}>{text}</p>
      ))}
      {tools.length > 0 && <p>Weggelaten, want geen eten: {tools.join(", ")}.</p>}
      <button type="button" className="text" onClick={onDiscard}>
        Weggooien
      </button>
    </div>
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
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);

  const recipes = byId(cookbook.recipes);
  const main = recipes.get(draft.variant_of ?? "");
  const sauces = saucesFor(recipes.get(draft.id), cookbook.recipes);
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
    const request = toRequest(complete, known, sauces);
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
        {draft.imported && !conflict && <Imported draft={draft} onDiscard={discard} />}
        {resumed && touched && !conflict && !draft.imported && (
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
        <div className="field">
          <strong>Soort recept</strong>
          <div className="chips" role="group" aria-label="Soort recept">
            {KINDS.map((kind) => {
              const kinds = draft.kinds ?? ["dinner"];
              return (
                <button
                  key={kind}
                  type="button"
                  className="chip"
                  aria-pressed={kinds.includes(kind)}
                  onClick={() => change({ kinds: toggleKind(kinds, kind) })}
                >
                  {KIND_NAMES[kind]}
                </button>
              );
            })}
          </div>
        </div>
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
        <IngredientFields
          lines={draft.lines}
          adding={draft.adding}
          known={known}
          onChange={change}
        />

        {sauces.length > 0 && !draft.kinds?.includes("sauce") && (
          <LinkSauces
            sauces={sauces}
            chosen={draft.sauces ?? []}
            onChange={(chosen) => change({ sauces: chosen })}
          />
        )}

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
