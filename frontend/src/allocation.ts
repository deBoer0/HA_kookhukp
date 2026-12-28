/**
 * Divide what is in the house over the planned meals.
 *
 * The server does the same in allocation.py, to send reminders. Both are tested
 * with tests/allocation_cases.json.
 */

import { convert } from "./amounts";
import {
  byId,
  byMoment,
  leftoverProduct,
  productOf,
  sameName,
  type CookbookRows,
  type Ingredient,
  type Lot,
  type Meal,
  type Product,
  type Recipe,
  type Settings,
} from "./model";
import { usualSize } from "./needs";
import { ingredientsOf } from "./parts";

export interface Line {
  product: Product;
  /** Which one of the flattened ingredients of the recipe this is, or -1 for leftovers. */
  index: number;
  ingredient: Ingredient;
  optional: boolean;
  /** A bit of it, that we never call missing. */
  pinch: boolean;
  /** In the unit of the product, or null if we cannot tell. */
  needed: number | null;
  missing: number | null;
  /** Without an amount it is some of it. */
  takes: { lot: Lot; amount: number | null }[];
}

export interface Thaw {
  meal: Meal;
  /** Without an amount it is everything. */
  parts: { lot: Lot; product: Product; amount: number | null }[];
  latest: Date;
}

/** For something in the freezer of which nobody has said how long it takes. */
export const DEFAULT_THAW_HOURS = 24;

const DEFAULT_SETTINGS: Pick<Settings, "meal_times" | "remind_at"> = {
  meal_times: { breakfast: "08:00", lunch: "12:30", dinner: "18:00" },
  remind_at: "20:00",
};
export const settingsOf = (cookbook: CookbookRows) => cookbook.settings[0] ?? DEFAULT_SETTINGS;

function neededAmount({ amount, unit }: Ingredient, factor: number, product: Product) {
  if (amount === null) {
    return null;
  }
  const converted = convert(amount * factor, unit, product);
  if (converted.type === "packages") {
    const size = usualSize(product);
    return size === null ? null : converted.value * size;
  }
  return converted.type === "amount" ? converted.value : null;
}

const compare = <T extends string | number | boolean>(a: T, b: T) => (a < b ? -1 : a > b ? 1 : 0);

/** When to use a lot: an open pack in the freezer goes before a new one. */
function turnOf({ place, opened }: Lot): number {
  if (place === "freezer") {
    return opened ? 1 : 3;
  }
  return opened || place === "fridge" ? 0 : 2;
}

/** The lots that can be used for a product, in the order in which to use them. */
export function candidates(
  product: Product,
  products: ReadonlyMap<string, Product>,
  lots: Lot[],
): Lot[] {
  const order = [
    product.id,
    ...product.substitutes.filter((id) => products.get(id)?.unit === product.unit),
  ];
  return lots
    .filter((lot) =>
      product.leftover
        ? lot.product_id === null && sameName(lot.name ?? "", product.name)
        : lot.product_id !== null && order.includes(lot.product_id),
    )
    .sort(
      (a, b) =>
        order.indexOf(a.product_id ?? "") - order.indexOf(b.product_id ?? "") ||
        turnOf(a) - turnOf(b) ||
        compare(!a.opened, !b.opened) ||
        compare(a.best_before ?? "9999", b.best_before ?? "9999") ||
        a.added_at - b.added_at ||
        compare(a.id, b.id),
    );
}

/** Give the first of these meals what it needs, then the second, and so on. */
export function allocateInOrder(
  meals: Meal[],
  recipes: Recipe[],
  products: Product[],
  lots: Lot[],
): Map<string, Line[]> {
  const recipesById = byId(recipes);
  const productsById = byId(products);
  const left = new Map(lots.map((lot) => [lot.id, lot.amount ?? Infinity]));
  const result = new Map<string, Line[]>();
  for (const meal of meals) {
    const lines: Line[] = [];
    result.set(meal.id, lines);
    const needs = ingredientsOf(meal, recipesById).map((row, index) => ({
      ...row,
      index,
      product: productsById.get(row.ingredient.product_id ?? ""),
    }));
    if (meal.leftover) {
      needs.unshift({
        index: -1,
        product: leftoverProduct(meal.name),
        ingredient: { product_id: null, amount: 1, unit: "stuks", note: "", optional: false },
        factor: meal.servings,
        optional: false,
        pinch: false,
      });
    }
    for (const { index, product, ingredient, factor, optional, pinch } of needs) {
      if (!product) {
        continue;
      }
      const needed = neededAmount(ingredient, factor, product);
      let missing = product.always_there ? 0 : needed;
      const takes: Line["takes"] = [];
      for (const lot of product.always_there ? [] : candidates(product, productsById, lots)) {
        const available = left.get(lot.id)!;
        if (available <= 1e-6) {
          continue;
        }
        if (missing === null) {
          takes.push({ lot, amount: null });
          break;
        }
        if (missing <= 1e-6) {
          break;
        }
        if (available === Infinity) {
          takes.push({ lot, amount: null });
          missing = 0;
          break;
        }
        const amount = Math.min(missing, available);
        left.set(lot.id, available - amount);
        missing -= amount;
        takes.push({ lot, amount });
      }
      lines.push({ product, index, ingredient, optional, pinch, needed, missing, takes });
    }
  }
  return result;
}

export const allocate = (
  meals: Meal[],
  { recipes, products, stock }: Pick<CookbookRows, "recipes" | "products" | "stock">,
) => allocateInOrder([...meals].sort(byMoment), recipes, products, stock);

/** Nobody takes 300 g out of a frozen pack of 500 g. */
function amountToThaw(lot: Lot, taken: number | null, product: Product): number | null {
  if (taken === null || lot.amount === null) {
    return null;
  }
  let amount: number;
  if (lot.size !== null) {
    amount = Math.ceil(taken / lot.size - 1e-6) * lot.size;
  } else if (product.unit === "stuks") {
    amount = Math.ceil(taken - 1e-6);
  } else {
    return null;
  }
  return amount < lot.amount ? amount : null;
}

/** What has to come out of the freezer for meals that are still ahead. */
export function findThaws(cookbook: CookbookRows, now = new Date()): Thaw[] {
  const times = settingsOf(cookbook).meal_times;
  const eatenAt = ({ date, slot }: Meal) =>
    new Date(`${date}T${times[slot === "dessert" ? "dinner" : slot]}`);
  const ahead = cookbook.meals.filter((meal) => !meal.cooked && eatenAt(meal) > now);
  const allocated = allocate(ahead, cookbook);
  const products = byId(cookbook.products);
  return ahead.flatMap((meal) => {
    const parts = new Map<string, Thaw["parts"][number]>();
    let longest = 0;
    for (const { optional, takes } of allocated.get(meal.id)!) {
      for (const { lot, amount } of takes) {
        const product = productOf(lot, products);
        const hours = product.thaw_hours ?? DEFAULT_THAW_HOURS;
        if (lot.place === "freezer" && !optional && hours > 0) {
          longest = Math.max(longest, hours);
          parts.set(lot.id, { lot, product, amount: amountToThaw(lot, amount, product) });
        }
      }
    }
    const latest = new Date(eatenAt(meal).getTime() - longest * 3_600_000);
    return parts.size ? [{ meal, parts: [...parts.values()], latest }] : [];
  });
}
