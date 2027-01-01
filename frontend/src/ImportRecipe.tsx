/** Take over a recipe from a website. */

import { useEffect, useRef, useState } from "react";
import { Field } from "./fields";
import { emptyLine } from "./IngredientFields";
import { newId, type Recipe } from "./model";
import type { Draft } from "./RecipeForm";
import { Header, NoData, useShell } from "./shell";
import { toWebLines } from "./webingredient";
import { decodePage, findUrl, nameFrom, readPage, readText, samePage, siteOf, type WebRecipe } from "./webpage";

export const IMPORT_DRAFT = "recipe:import";

const PASTE =
  "Open het recept in je browser, kies “Alles selecteren” en “Kopiëren”, en plak het hieronder.";

const problemOf = (code: string, site: string) => {
  switch (code) {
    case "offline":
      return "Geen verbinding met de server. Probeer het opnieuw zodra er weer verbinding is.";
    case "unknown_command":
      return "Hiervoor moet Kookhulp in Home Assistant eerst worden bijgewerkt.";
    case "page_missing":
      return `Deze pagina bestaat niet op ${site}. Controleer de link.`;
    case "page_blocked":
      return `${site} laat Kookhulp de pagina niet lezen. Het kan wel met de tekst. ${PASTE}`;
    case "no_recipe":
      return `Op deze pagina van ${site} vindt Kookhulp geen ingrediënten. Klopt de link, dan kan het met de tekst. ${PASTE}`;
    default:
      return `${site} is niet te bereiken. Controleer de link, of gebruik de tekst. ${PASTE}`;
  }
};

export function ImportRecipe() {
  const { state, sync, phone, navigate } = useShell();
  const [address, setAddress] = useState("");
  const [text, setText] = useState("");
  const [withText, setWithText] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [draft, setDraft] = useState<Draft>();
  const active = useRef(true);

  useEffect(() => {
    active.current = true;
    sync.storage
      .loadDraft<Draft>(IMPORT_DRAFT)
      .then((found) => active.current && setDraft(found))
      .catch(() => undefined);
    return () => {
      active.current = false;
    };
  }, [sync]);

  const url = findUrl(address);
  const known: Recipe | undefined =
    url && state.cookbook ? state.cookbook.recipes.find((recipe) => samePage(recipe.source, url)) : undefined;

  const open = async (recipe: WebRecipe) => {
    const { lines, tools } = toWebLines(recipe.ingredients, state.cookbook!.products, recipe.guessed);
    const made: Draft = {
      id: newId(),
      base_rev: 0,
      variant_of: null,
      kinds: recipe.kinds,
      sauces: [],
      name: recipe.name,
      servings: recipe.servings === null ? "" : String(recipe.servings),
      minutes: recipe.minutes === null ? "" : String(recipe.minutes),
      method: recipe.steps.join("\n").slice(0, 20000),
      source: (url ?? "").slice(0, 500),
      lines,
      adding: emptyLine(),
      imported: { site: url ? siteOf(url) : "", yields: recipe.yields, tools },
    };
    try {
      await sync.storage.saveDraft(IMPORT_DRAFT, made);
    } catch {
      setProblem("Deze telefoon kan niets bewaren. Maak ruimte vrij en probeer het opnieuw.");
      return;
    }
    if (active.current) {
      navigate({ page: "edit-recipe", imported: true }, true);
    }
  };

  const load = async () => {
    if (!url) {
      setProblem("Dit is geen link. Kopieer het adres van het recept uit je browser.");
      return;
    }
    setBusy(true);
    setProblem("");
    try {
      const { body, content_type } = await sync.readPage(url, phone);
      const recipe = readPage(decodePage(body, content_type));
      if (!recipe) {
        throw { code: "no_recipe" };
      }
      await open(recipe);
    } catch (err) {
      const { code = "" } = err as { code?: string };
      if (active.current) {
        setProblem(problemOf(code, siteOf(url)));
        setWithText(!["offline", "unknown_command", "page_missing"].includes(code));
      }
    } finally {
      setBusy(false);
    }
  };

  const useText = async () => {
    const recipe = readText(text);
    if (recipe && recipe.ingredients.length > 0) {
      setProblem("");
      await open({ ...recipe, name: url ? nameFrom(text, url) : "" });
    } else {
      setProblem(
        "In deze tekst staan geen ingrediënten onder een kop zoals “Ingrediënten”. Kopieer de hele pagina, met die kop erbij.",
      );
    }
  };

  return (
    <div className="page">
      <Header title="Recept van website" withBack />
      <main>
        {!state.cookbook ? (
          <NoData />
        ) : (
          <>
            {draft && (
              <div className="notice row">
                <span>Je was nog bezig met {draft.name || "een recept"}.</span>
                <button
                  type="button"
                  className="text"
                  onClick={() => navigate({ page: "edit-recipe", imported: true }, true)}
                >
                  Verder
                </button>
              </div>
            )}
            {problem && (
              <p className="notice warning" role="alert">
                {problem}
              </p>
            )}
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void load();
              }}
            >
              <Field label="Link" hint="Plak hier het adres van het recept. Je controleert alles voordat het wordt opgeslagen.">
                {(id) => (
                  <input
                    id={id}
                    inputMode="url"
                    placeholder="https://"
                    value={address}
                    autoComplete="off"
                    autoCapitalize="none"
                    enterKeyHint="go"
                    onChange={(event) => setAddress(event.target.value)}
                  />
                )}
              </Field>
              {known && (
                <div className="notice row">
                  <span>Dit recept staat er al: {known.name}.</span>
                  <button type="button" className="text" onClick={() => navigate({ page: "recipe", id: known.id })}>
                    Bekijken
                  </button>
                </div>
              )}
              <button type="submit" className="primary" disabled={busy || state.status !== "online"}>
                {busy ? "Recept ophalen…" : "Recept ophalen"}
              </button>
              {state.status !== "online" && <p className="hint">Ophalen kan pas als er weer verbinding is.</p>}
            </form>
            {withText ? (
              <div className="spaced">
                <Field label="Tekst van de pagina" hint={problem ? undefined : PASTE}>
                  {(id) => <textarea id={id} rows={8} value={text} onChange={(event) => setText(event.target.value)} />}
                </Field>
                <button type="button" className="primary" disabled={!text.trim()} onClick={() => void useText()}>
                  Tekst gebruiken
                </button>
              </div>
            ) : (
              <button type="button" className="text spaced" onClick={() => setWithText(true)}>
                Tekst plakken in plaats van een link
              </button>
            )}
          </>
        )}
      </main>
    </div>
  );
}
