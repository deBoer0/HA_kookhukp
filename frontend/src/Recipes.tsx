import { useRef, useState } from "react";
import { formatAmount } from "./amounts";
import {
  byId,
  type CookbookRows,
  kindsOf,
  type Recipe,
  type Kind,
  KIND_NAMES,
  KINDS,
} from "./model";
import { flatten } from "./parts";
import { fileName, fromFile, shareFile, toFile } from "./share";
import { Header, Icon, icons, NoData, useShell } from "./shell";
import { familyOf, isFor, mainRecipes } from "./variants";

/** What to tell when saving fails for a reason that is the same everywhere. */
export const requestProblem = (code: string) =>
  code === "offline"
    ? "Geen verbinding met de server. Probeer het opnieuw zodra er weer verbinding is."
    : code === "not_found"
      ? "Dit bestaat niet meer."
      : "Dit is geweigerd. Er is niets opgeslagen.";

const normalize = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("nl");

/** Whether every word occurs in the name, an ingredient or its other names. */
function matches(
  recipe: Recipe,
  words: string[],
  productText: Map<string, string>,
  recipes: ReadonlyMap<string, Recipe>,
): boolean {
  const text = [
    normalize(recipe.name),
    ...recipe.ingredients.map((line) => normalize(recipes.get(line.part_id ?? "")?.name ?? "")),
    ...flatten(recipe, 1, recipes).map(
      ({ ingredient }) => productText.get(ingredient.product_id ?? "") ?? "",
    ),
  ].join("\n");
  return words.every((word) => text.includes(word));
}

const kindText = (recipe: Recipe) =>
  kindsOf(recipe)
    .map((kind) => KIND_NAMES[kind])
    .join(", ")
    .toLocaleLowerCase("nl");

export function Recipes({ kind }: { kind?: Kind }) {
  const { state, navigate } = useShell();
  const [search, setSearch] = useState("");
  const { cookbook } = state;
  const words = normalize(search).split(/\s+/).filter(Boolean);
  const productText = new Map(
    cookbook?.products.map((row) => [row.id, normalize([row.name, ...row.aliases].join("\n"))]),
  );
  const recipes = byId(cookbook?.recipes ?? []);
  // Someone who searches may be looking for a variant.
  const listed = words.length ? (cookbook?.recipes ?? []) : mainRecipes(cookbook?.recipes ?? []);
  const found = listed.filter(
    (recipe) =>
      (!kind ||
        (words.length
          ? kindsOf(recipe).includes(kind)
          : isFor(recipe, kind, cookbook?.recipes ?? []))) &&
      matches(recipe, words, productText, recipes),
  );
  const variantText = (recipe: Recipe) => {
    if (recipe.variant_of) {
      const main = recipes.get(recipe.variant_of);
      return main && `variant van ${main.name}`;
    }
    const count = familyOf(recipe, cookbook?.recipes ?? []).length - 1;
    return count > 0 && (count === 1 ? "1 variant" : `${count} varianten`);
  };

  return (
    <>
      <Header title="Recepten" />
      <main>
        {!cookbook && <NoData />}
        {cookbook && (
          <>
            <div className="bar">
              <button
                type="button"
                className="primary grow"
                onClick={() => navigate({ page: "edit-recipe", kind })}
              >
                Nieuw recept
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => navigate({ page: "products" })}
              >
                Producten
              </button>
            </div>
            <div className="bar second">
              <button
                type="button"
                className="secondary grow"
                onClick={() => navigate({ page: "import-recipe" })}
              >
                Recept van website
              </button>
            </div>
            {cookbook.recipes.length === 0 ? (
              <p className="empty">Er staan nog geen recepten in. Begin met jullie favoriet.</p>
            ) : (
              <>
                <input
                  type="search"
                  className="search"
                  aria-label="Zoeken in recepten"
                  placeholder="Zoek op naam of ingrediënt"
                  value={search}
                  enterKeyHint="search"
                  onChange={(event) => setSearch(event.target.value)}
                />
                <div className="chips" role="group" aria-label="Soort recept">
                  {[undefined, ...KINDS].map((row) => (
                    <button
                      key={row ?? "all"}
                      type="button"
                      className="chip"
                      aria-pressed={kind === row}
                      onClick={() => navigate({ page: "recipes", kind: row }, true)}
                    >
                      {row ? KIND_NAMES[row] : "Alles"}
                    </button>
                  ))}
                </div>
              </>
            )}
            {cookbook.recipes.length > 0 && found.length === 0 && (
              <p className="empty">
                {words.length
                  ? `Geen recept gevonden voor “${search.trim()}”.`
                  : `Er is nog geen recept voor ${KIND_NAMES[kind!].toLocaleLowerCase("nl")}.`}
              </p>
            )}
            {found.length > 0 && (
              <ul aria-label="Recepten">
                {found.map((recipe) => (
                  <LinkRow
                    key={recipe.id}
                    title={recipe.name}
                    details={[
                      recipe.minutes && `${recipe.minutes} min`,
                      servings(recipe.servings),
                      kindText(recipe) !== "avondeten" && kindText(recipe),
                      variantText(recipe),
                    ]}
                    onClick={() => navigate({ page: "recipe", id: recipe.id })}
                  />
                ))}
              </ul>
            )}
            <ShareRecipes cookbook={cookbook} />
          </>
        )}
      </main>
    </>
  );
}

/** Returns what sends these recipes to someone else. */
function useShare(chosen: Recipe[], title: string) {
  const { state, phone, showToast } = useShell();
  return () => {
    if (state.cookbook) {
      const text = toFile(chosen, state.cookbook);
      void shareFile(fileName(title), text, phone).then(
        (said) => said && showToast({ text: said }),
      );
    }
  };
}

function ShareButton({ recipe }: { recipe: Recipe }) {
  const share = useShare([recipe], recipe.name);
  return (
    <button type="button" className="secondary" onClick={share}>
      Delen
    </button>
  );
}

/** Send all recipes to someone else who uses Kookhulp, or add those of someone else. */
function ShareRecipes({ cookbook }: { cookbook: CookbookRows }) {
  const { sync, state, showToast } = useShell();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const share = useShare(cookbook.recipes, "alle recepten");
  const input = useRef<HTMLInputElement>(null);

  const add = async (file: File) => {
    setBusy(true);
    setProblem("");
    try {
      const shared = fromFile(await file.text());
      const { recipes } = await sync.request({ type: "kookhulp/recipe/import", ...shared });
      const known = shared.recipes.length - recipes.length;
      const added =
        recipes.length === 0
          ? "Geen nieuwe recepten."
          : recipes.length === 1
            ? `${recipes[0]!.name} toegevoegd.`
            : `${recipes.length} recepten toegevoegd.`;
      const same = known === 1 ? "1 stond er al." : `${known} stonden er al.`;
      showToast({ text: known ? `${added} ${same}` : added });
    } catch (err) {
      const { code, message } = err as { code?: string; message: string };
      setProblem(
        code === "invalid_file" || code === "invalid_format"
          ? "Er klopt iets niet in dit bestand. Er is niets toegevoegd."
          : code
            ? requestProblem(code)
            : message,
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="spaced">
      {problem && (
        <p className="notice warning" role="alert">
          {problem}
        </p>
      )}
      <div className="chips">
        {cookbook.recipes.length > 0 && (
          <button type="button" className="text" onClick={share}>
            Alle recepten delen
          </button>
        )}
        <button
          type="button"
          className="text"
          disabled={busy || state.status !== "online"}
          onClick={() => input.current?.click()}
        >
          {busy ? "Importeren…" : "Recepten importeren"}
        </button>
      </div>
      <input
        ref={input}
        type="file"
        hidden
        aria-label="Bestand met recepten"
        onChange={(event) => {
          const file = event.target.files?.[0];
          // So that the same file can be chosen again.
          event.target.value = "";
          if (file) {
            void add(file);
          }
        }}
      />
    </section>
  );
}

interface LinkRowProps {
  title: string;
  details: (string | number | null | undefined | false)[];
  onClick: () => void;
}

export function LinkRow({ title, details, onClick }: LinkRowProps) {
  const text = details.filter(Boolean).join(" · ");
  return (
    <li>
      <button type="button" className="toggle link" onClick={onClick}>
        <span className="label">
          <span className="product">{title}</span>
          {text && <span className="person">{text}</span>}
        </span>
        <Icon path={icons.next} />
      </button>
    </li>
  );
}

export const servings = (count: number) =>
  // A part of a recipe can be for 2½ servings.
  `${formatAmount(count, "")} ${count === 1 ? "portie" : "porties"}`;

interface RecipePageProps {
  id: string;
  /** For how many it is planned. */
  servings?: number;
}

export function RecipePage({ id, servings: planned }: RecipePageProps) {
  const { state, sync, showToast, navigate, back } = useShell();
  const recipe = state.cookbook?.recipes.find((row) => row.id === id);
  const [wanted, setWanted] = useState<number | null>(planned ?? null);
  const [busy, setBusy] = useState(false);

  if (!state.cookbook || !recipe) {
    return (
      <>
        <Header title="Recept" withBack />
        <main>
          {state.cookbook ? <p className="empty">Dit recept is verwijderd.</p> : <NoData />}
        </main>
      </>
    );
  }

  const setRemoved = (removed: boolean) =>
    sync.request({ type: "kookhulp/recipe/set_removed", key: id, removed });

  const remove = async () => {
    setBusy(true);
    try {
      await setRemoved(true);
    } catch (err) {
      showToast({ text: requestProblem((err as { code: string }).code) });
      setBusy(false);
      return;
    }
    back();
    showToast({
      text: `${recipe.name} verwijderd.`,
      undo: () => {
        setRemoved(false).catch((err: { code: string }) =>
          showToast({ text: requestProblem(err.code) }),
        );
      },
    });
  };

  const count = wanted ?? recipe.servings;
  const family = familyOf(recipe, state.cookbook.recipes);
  const sauces = state.cookbook.recipes.filter((other) => recipe.sauces?.includes(other.id));
  const usedIn = state.cookbook.recipes.filter((other) =>
    other.ingredients.some((line) => line.part_id === id),
  );
  const steps = recipe.method
    .split("\n")
    .map((step) => step.trim().replace(/^\d+[.)]\s+/, ""))
    .filter(Boolean);

  return (
    <>
      <Header title={recipe.name} withBack>
        {state.status === "online" ? (
          <button
            type="button"
            className="icon"
            aria-label="Recept wijzigen"
            onClick={() => navigate({ page: "edit-recipe", id })}
          >
            <Icon path={icons.edit} />
          </button>
        ) : undefined}
      </Header>
      <main>
        <p className="meta">
          <span>
            {kindsOf(recipe)
              .map((kind) => KIND_NAMES[kind])
              .join(", ")}
          </span>
          {recipe.minutes && <span>{recipe.minutes} minuten</span>}
          {recipe.source && <Source source={recipe.source} />}
        </p>

        {family.length > 1 && (
          <div className="chips" role="group" aria-label="Varianten">
            {family.map((other) => (
              <button
                key={other.id}
                type="button"
                className="chip"
                aria-pressed={other.id === id}
                onClick={() =>
                  navigate({ page: "recipe", id: other.id, servings: wanted ?? undefined }, true)
                }
              >
                {other.name}
              </button>
            ))}
          </div>
        )}

        <div className="section-head">
          <h2>Ingrediënten</h2>
          <Stepper value={count} onChange={setWanted} />
        </div>
        {count !== recipe.servings && (
          <p className="scaled">
            Omgerekend van {servings(recipe.servings)}. Tijden en stappen zijn niet aangepast.
            <button type="button" className="text" onClick={() => setWanted(null)}>
              Terugzetten
            </button>
          </p>
        )}
        <Ingredients recipe={recipe} cookbook={state.cookbook} factor={count / recipe.servings} />

        {sauces.length > 0 && (
          <>
            <h2 className="spaced">Sauzen voor erbij</h2>
            <div className="chips" role="group" aria-label="Sauzen voor erbij">
              {sauces.map((sauce) => (
                <button
                  key={sauce.id}
                  type="button"
                  className="chip"
                  onClick={() => navigate({ page: "recipe", id: sauce.id, servings: count })}
                >
                  {sauce.name}
                </button>
              ))}
            </div>
          </>
        )}

        <div className="chips spaced">
          <button
            type="button"
            className="secondary"
            onClick={() => navigate({ page: "edit-meal", recipe: id })}
          >
            In de planning zetten
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => navigate({ page: "edit-recipe", copy: id })}
          >
            Variant maken
          </button>
          <ShareButton recipe={recipe} />
        </div>

        <h2 className="spaced">Bereiding</h2>
        {steps.length === 0 && <p className="hint">Er is geen bereiding ingevuld.</p>}
        {steps.length === 1 && <p className="step">{steps[0]}</p>}
        {steps.length > 1 && (
          <ol>
            {steps.map((step, index) => (
              <li key={index}>{step}</li>
            ))}
          </ol>
        )}

        {usedIn.length > 0 ? (
          <p className="hint spaced">
            Zit in: {usedIn.map((other) => other.name).join(", ")}. Haal het daar eerst uit als je
            dit recept wilt verwijderen.
          </p>
        ) : (
          <button
            type="button"
            className="text danger spaced"
            disabled={busy || state.status !== "online"}
            onClick={() => void remove()}
          >
            Recept verwijderen
          </button>
        )}
      </main>
    </>
  );
}

interface StepperProps {
  value: number;
  onChange: (value: number) => void;
}

/** Choose a number of servings. */
export function Stepper({ value, onChange }: StepperProps) {
  return (
    <div className="stepper" role="group" aria-label="Aantal porties">
      <button
        type="button"
        className="icon"
        aria-label="Eén portie minder"
        disabled={value <= 1}
        onClick={() => onChange(Math.max(1, value - 1))}
      >
        <Icon path={icons.remove} />
      </button>
      <output>{servings(value)}</output>
      <button
        type="button"
        className="icon"
        aria-label="Eén portie meer"
        disabled={value >= 100}
        onClick={() => onChange(value + 1)}
      >
        <Icon path={icons.add} />
      </button>
    </div>
  );
}

function Source({ source }: { source: string }) {
  let url: URL | undefined;
  try {
    url = new URL(source);
  } catch {
    // A cookbook or a person.
  }
  return url && /^https?:$/.test(url.protocol) ? (
    <a href={url.href} target="_blank" rel="noopener noreferrer">
      {url.hostname.replace(/^www\./, "")}
    </a>
  ) : (
    <span>Bron: {source}</span>
  );
}

interface IngredientsProps {
  recipe: Recipe;
  cookbook: CookbookRows;
  factor: number;
}

function Ingredients({ recipe, cookbook, factor }: IngredientsProps) {
  const { navigate } = useShell();
  const products = byId(cookbook.products);
  const recipes = byId(cookbook.recipes);
  if (recipe.ingredients.length === 0) {
    return <p className="hint">Er zijn geen ingrediënten ingevuld.</p>;
  }
  return (
    <ul aria-label="Ingrediënten" className="ingredients">
      {recipe.ingredients.map((line, index) => {
        const part = recipes.get(line.part_id ?? "");
        const product = products.get(line.product_id ?? "");
        const others = (product?.substitutes ?? []).flatMap(
          (other) => products.get(other)?.name ?? [],
        );
        const details = [
          line.note,
          line.optional && "mag je weglaten",
          others.length > 0 && `kan ook met ${others.join(", ")}`,
        ].filter(Boolean);
        if (part) {
          const count = (line.amount ?? 0) * factor;
          return (
            <li key={index}>
              <button
                type="button"
                className="toggle link"
                onClick={() => navigate({ page: "recipe", id: part.id, servings: count })}
              >
                <span className="measure">{servings(count)}</span>
                <span className="label">
                  <span className="product">{part.name}</span>
                  <span className="person">{["recept", ...details].join(" · ")}</span>
                </span>
                <Icon path={icons.next} />
              </button>
            </li>
          );
        }
        return (
          <li key={index}>
            <span className="measure">{formatAmount(line.amount, line.unit, factor)}</span>
            <span className="label">
              <span className="product">{product?.name ?? "Onbekend product"}</span>
              {details.length > 0 && <span className="person">{details.join(" · ")}</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
