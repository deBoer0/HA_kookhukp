/** Typing the ingredients of a recipe, or of a meal without one. */

import { type Ref, useRef, useState } from "react";
import {
  baseUnitFor,
  formatAmount,
  formatExact,
  parseAmount,
  parseLine,
  UNIT_NAMES,
} from "./amounts";
import { suggest, Suggestions } from "./fields";
import {
  type CookbookRows,
  findProduct,
  type Ingredient,
  newId,
  type NewProduct,
  type Product,
  type Recipe,
  sameName,
} from "./model";
import { servings } from "./Recipes";
import { Icon, icons } from "./shell";

/** An ingredient as typed: the product is looked up when saving. */
export interface Line {
  key: string;
  amount: string;
  /** Empty when not chosen; see unitOf. */
  unit: string;
  name: string;
  /** When it is another recipe, that was chosen from the suggestions. */
  part_id?: string | null;
  note: string;
  optional: boolean;
  /** What the site said, if it comes from one. */
  original?: string;
  /** Whether we may have understood the site wrong, and nobody looked at it yet. */
  check?: boolean;
}

/** What an ingredient can be. */
export interface Known {
  products: Product[];
  /** Without this recipe itself and the ones that contain it. */
  recipes: Recipe[];
  /** For how many this recipe is, which is also what to expect of its parts. */
  servings: string;
}

export const emptyLine = (): Line => ({
  key: newId(),
  amount: "",
  unit: "",
  name: "",
  note: "",
  optional: false,
});

export const toLines = (ingredients: Ingredient[], cookbook: CookbookRows): Line[] =>
  ingredients.map((line) => ({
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
  }));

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
export function readAdding(line: Line, known: Known): Line[] {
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

/** Returns what to send to the server, or what is wrong. */
export function toIngredients(
  lines: Line[],
  known: Known,
): { ingredients: Ingredient[]; new_products: NewProduct[] } | string {
  const newProducts: NewProduct[] = [];
  const ingredients: Ingredient[] = [];
  for (const line of lines) {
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
        amount: amount ?? parseAmount(known.servings),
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
  return { ingredients, new_products: newProducts };
}

interface IngredientFieldsProps {
  lines: Line[];
  /** What is in the fields for a new ingredient. */
  adding: Line;
  known: Known;
  /** Only ask how much of what. */
  simple?: boolean;
  onChange: (values: { lines?: Line[]; adding?: Line }) => void;
}

export function IngredientFields(props: IngredientFieldsProps) {
  const { lines, adding, known, simple, onChange } = props;
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <>
      {lines.length > 0 && (
        <ul aria-label="Ingrediënten" className="ingredients">
          {lines.map((line) =>
            editing === line.key ? (
              <EditLine
                key={line.key}
                line={line}
                known={known}
                simple={simple}
                onChange={(values) =>
                  onChange({
                    lines: lines.map((other) =>
                      other.key === line.key ? { ...other, ...values } : other,
                    ),
                  })
                }
                onRemove={() =>
                  onChange({ lines: lines.filter((other) => other.key !== line.key) })
                }
                onDone={() => {
                  setEditing(null);
                  if (line.check) {
                    onChange({
                      lines: lines.map((other) =>
                        other.key === line.key ? { ...other, check: false } : other,
                      ),
                    });
                  }
                }}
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
        line={adding}
        known={known}
        simple={simple}
        onChange={(values) => onChange({ adding: { ...adding, ...values } })}
        onAdd={(added) => onChange({ lines: [...lines, ...added], adding: emptyLine() })}
        onPaste={(added) => onChange({ lines: [...lines, ...added] })}
      />
    </>
  );
}

interface AddLineProps extends LineProps {
  onChange: (values: Partial<Line>) => void;
  onAdd: (lines: Line[]) => void;
  /** Add these, and leave what is in the fields. */
  onPaste: (lines: Line[]) => void;
}

function AddLine({ line, known, simple, onChange, onAdd, onPaste }: AddLineProps) {
  const amountInput = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);

  return (
    <form
      className="add-line"
      aria-label={simple ? "Nieuw product" : "Nieuw ingrediënt"}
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
        simple={simple}
        onChange={onChange}
        amountInput={amountInput}
        nameInput={nameInput}
        onPasteLines={(text) => onPaste(readLines(text, known))}
      />
      <button type="submit" className="secondary">
        {simple ? "Product toevoegen" : "Ingrediënt toevoegen"}
      </button>
      {!simple && <p className="hint">Je kunt bij Product ook een hele lijst plakken.</p>}
    </form>
  );
}

interface LineProps {
  line: Line;
  known: Known;
  simple?: boolean;
}

/** Whether the site has other words than what the form shows already. */
function saysMore(line: Line, known: Known): boolean {
  const same = (text: string) => text.replace(/[\s,]+/g, "").toLocaleLowerCase("nl");
  const amount = parseAmount(line.amount);
  const shown = [formatAmount(amount, unitOf(line, known)), line.name, line.note].join("");
  return line.original !== undefined && same(line.original) !== same(shown);
}

function LineRow({ line, known, onEdit }: LineProps & { onEdit: () => void }) {
  const part = partOf(line, known);
  const product = part ? undefined : findProduct(known.products, line.name);
  const amount = parseAmount(line.amount || (part ? known.servings : ""));
  const details = [
    line.check && "controleren",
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
          {saysMore(line, known) && <span className="person">Site: {line.original}</span>}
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
  const { line, known, simple, onChange, amountInput, nameInput, onPasteLines } = props;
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
        placeholder={simple ? "Product" : "Product of recept"}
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
      {!simple && (
        <>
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
      )}
    </>
  );
}

interface EditLineProps extends LineProps {
  onChange: (values: Partial<Line>) => void;
  onRemove: () => void;
  onDone: () => void;
}

function EditLine({ line, known, simple, onChange, onRemove, onDone }: EditLineProps) {
  return (
    <li className="editing">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onDone();
        }}
      >
        {line.original && <p className="hint">Site: {line.original}</p>}
        <LineFields line={line} known={known} simple={simple} onChange={onChange} />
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
