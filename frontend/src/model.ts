import type { BaseUnit } from "./amounts";

export interface Item {
  id: string;
  name: string;
  quantity: string;
  added_by: string | null;
  added_at: number;
  checked: boolean;
  checked_by: string | null;
  removed: boolean;
  /** Goes up with every change on the server. 0 means: only on this phone. */
  rev: number;
}

export interface Product {
  id: string;
  name: string;
  unit: BaseUnit;
  /** Other ways to express an amount, such as 1 blik = 400 g. */
  units: { name: string; amount: number }[];
  aliases: string[];
  /** Ids of products that may take its place in a recipe. */
  substitutes: string[];
  removed: boolean;
  rev: number;
}

export interface Ingredient {
  product_id: string;
  amount: number | null;
  unit: string;
  note: string;
  optional: boolean;
}

export interface Recipe {
  id: string;
  name: string;
  servings: number;
  minutes: number | null;
  method: string;
  source: string;
  ingredients: Ingredient[];
  added_by: string | null;
  changed_by: string | null;
  removed: boolean;
  rev: number;
}

export interface CookbookRows {
  products: Product[];
  recipes: Recipe[];
}

export type NewProduct = Pick<Product, "id" | "name" | "unit">;

/** Unlike changes of the shopping list, these need a connection. */
export type CookbookRequest =
  | {
      type: "kookhulp/recipe/save";
      key: string;
      base_rev: number;
      recipe: Omit<Recipe, "id" | "added_by" | "changed_by" | "removed" | "rev">;
      new_products: NewProduct[];
    }
  | {
      type: "kookhulp/product/save";
      key: string;
      base_rev: number;
      product: Omit<Product, "id" | "removed" | "rev">;
      new_products: NewProduct[];
    }
  | {
      type: "kookhulp/recipe/set_removed" | "kookhulp/product/set_removed";
      key: string;
      removed: boolean;
    };

export type Change =
  | { type: "add"; id: string; name: string; quantity: string }
  | { type: "edit"; id: string; name?: string; quantity?: string }
  | { type: "check"; id: string; checked: boolean }
  | { type: "remove"; ids: string[] }
  | { type: "restore"; ids: string[] };

/** A change with a unique number, so that sending it twice does no harm. */
export type Op = Change & { op_id: string };

export type Items = ReadonlyMap<string, Item>;

/** crypto.randomUUID does not exist on http://, where the panel also runs. */
export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Take over changes from the server, unless we already know something newer. */
export function mergeRows<T extends { id: string; rev: number }>(
  rows: ReadonlyMap<string, T>,
  changed: T[],
): ReadonlyMap<string, T> {
  const merged = new Map(rows);
  for (const row of changed) {
    const known = merged.get(row.id);
    if (!known || known.rev <= row.rev) {
      merged.set(row.id, row);
    }
  }
  return merged;
}

export const byId = <T extends { id: string }>(rows: T[]): ReadonlyMap<string, T> =>
  new Map(rows.map((row) => [row.id, row]));

/** Show changes that the server has not confirmed yet. */
export function applyOps(items: Items, ops: Op[]): Items {
  const result = new Map(items);
  const update = (id: string, values: Partial<Item>) => {
    const item = result.get(id);
    if (item) {
      result.set(id, { ...item, ...values });
    }
  };
  for (const op of ops) {
    switch (op.type) {
      case "add":
        if (!result.has(op.id)) {
          result.set(op.id, {
            id: op.id,
            name: op.name,
            quantity: op.quantity,
            added_by: null,
            added_at: Date.now() / 1000,
            checked: false,
            checked_by: null,
            removed: false,
            rev: 0,
          });
        }
        break;
      case "edit":
        update(op.id, {
          ...(op.name !== undefined && { name: op.name }),
          ...(op.quantity !== undefined && { quantity: op.quantity }),
        });
        break;
      case "check":
        update(op.id, { checked: op.checked, checked_by: null });
        break;
      case "remove":
        op.ids.forEach((id) => update(id, { removed: true }));
        break;
      case "restore":
        op.ids.forEach((id) => update(id, { removed: false }));
        break;
    }
  }
  return result;
}

export const sameName = (a: string, b: string) =>
  a.trim().toLocaleLowerCase("nl") === b.trim().toLocaleLowerCase("nl");

export const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, "nl", { sensitivity: "base" });

/** Find a product by its name or one of its other names. */
export const findProduct = (products: Product[], name: string) =>
  products.find((product) => sameName(product.name, name)) ??
  products.find((product) => product.aliases.some((alias) => sameName(alias, name)));
