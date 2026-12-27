import { useState } from "react";
import { byId, byName, type CookbookRows, kindsOf, type Recipe } from "./model";
import { contains } from "./parts";

/** All sauces, except those that are in the dish already. */
export function saucesFor(dish: Recipe | undefined, recipes: Recipe[]): Recipe[] {
  const recipesById = byId(recipes);
  return recipes
    .filter(
      (row) => kindsOf(row).includes("sauce") && !(dish && contains(dish, row.id, recipesById)),
    )
    .sort(byName);
}

const toggle = (ids: string[], id: string) =>
  ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id];

interface SauceProps {
  chosen: string[];
  onChange: (chosen: string[]) => void;
}

/** For a recipe: which sauces go well with it. */
export function LinkSauces({ sauces, chosen, onChange }: SauceProps & { sauces: Recipe[] }) {
  return (
    <div className="field">
      <strong>Sauzen voor erbij</strong>
      <p className="hint">Hieruit kun je kiezen als je dit recept inplant.</p>
      <div className="chips" role="group" aria-label="Sauzen voor erbij">
        {sauces.map(({ id, name }) => (
          <button
            key={id}
            type="button"
            className="chip"
            aria-pressed={chosen.includes(id)}
            onClick={() => onChange(toggle(chosen, id))}
          >
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}

interface ChooseSaucesProps extends SauceProps {
  dish: Recipe | undefined;
  cookbook: CookbookRows;
}

/** For a planned meal: the sauces of its recipe, none, or any other. */
export function ChooseSauces({ dish, cookbook, chosen, onChange }: ChooseSaucesProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const all = saucesFor(dish, cookbook.recipes);
  const shown = cookbook.recipes
    .filter(
      (row) => chosen.includes(row.id) || (dish?.sauces?.includes(row.id) && all.includes(row)),
    )
    .sort(byName);
  const others = all.filter((row) => !shown.includes(row));
  if (!shown.length && !others.length) {
    return null;
  }
  const typed = search.trim().toLocaleLowerCase("nl");
  const found = others.filter((row) => row.name.toLocaleLowerCase("nl").includes(typed));
  return (
    <div className="field">
      <strong>Saus erbij</strong>
      <div className="chips" role="group" aria-label="Saus erbij">
        <button
          type="button"
          className="chip"
          aria-pressed={chosen.length === 0}
          onClick={() => onChange([])}
        >
          Geen saus
        </button>
        {shown.map(({ id, name }) => (
          <button
            key={id}
            type="button"
            className="chip"
            aria-pressed={chosen.includes(id)}
            onClick={() => onChange(toggle(chosen, id))}
          >
            {name}
          </button>
        ))}
        {others.length > 0 && (
          <button
            type="button"
            className="chip"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            Andere saus…
          </button>
        )}
      </div>
      {open && others.length > 0 && (
        <>
          <input
            type="search"
            aria-label="Zoek een saus"
            placeholder="Zoek een saus"
            value={search}
            autoComplete="off"
            onChange={(event) => setSearch(event.target.value)}
          />
          {found.length === 0 && (
            <p className="hint">Geen saus gevonden. Een nieuwe saus maak je bij Recepten.</p>
          )}
          <ul className="choices" aria-label="Andere sauzen">
            {found.map(({ id, name }) => (
              <li key={id}>
                <button
                  type="button"
                  className="toggle"
                  onClick={() => {
                    onChange([...chosen, id]);
                    setOpen(false);
                    setSearch("");
                  }}
                >
                  <span className="label">
                    <span className="product">{name}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
