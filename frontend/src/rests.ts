/** What a meal leaves of something fresh, while no other meal needs it soon. */

import { allocate, type Line } from "./allocation";
import { addDays, today } from "./dates";
import { byId, type CookbookRows, type Lot, type Meal, type Product, productOf } from "./model";
import { isShort } from "./needs";

export interface Rest {
  lot: Lot;
  product: Product;
  /** In the unit of the product. */
  amount: number;
}

/** After this many days nobody counts on half a leek any more. */
const DAYS = 7;

const TINY = 1e-6;

/** The part of a pack, or of a piece, that is open after this. */
function partOf(left: number, whole: number): number {
  const part = left - Math.floor(left / whole + TINY) * whole;
  return part > TINY ? part : 0;
}

/** Half a leek does not keep anywhere, but half a bag of rice does. */
function openPart(lot: Lot, { unit, opened_days }: Product, left: number, taken: number): number {
  if (opened_days === 0) {
    return 0;
  }
  if (unit === "stuks") {
    return partOf(left, 1);
  }
  if (lot.place !== "fridge") {
    return 0;
  }
  const part = lot.size === null ? left : partOf(left, lot.size);
  // Nobody uses up a liter of milk because of a dash of it.
  return part <= taken + TINY ? part : 0;
}

/** For every meal that is the last one to use something what is then left of it. */
export function findRests(
  meals: Meal[],
  allocated: ReadonlyMap<string, Line[]>,
  products: ReadonlyMap<string, Product>,
): Map<string, Rest[]> {
  const result = new Map<string, Rest[]>();
  const planned = meals.filter((meal) => allocated.has(meal.id));
  const takenBy = (meal: Meal, lot: Lot, lines = allocated.get(meal.id)!) =>
    lines
      .flatMap(({ takes }) => takes)
      .reduce((sum, take) => sum + (take.lot.id === lot.id ? (take.amount ?? 0) : 0), 0);
  for (const meal of planned) {
    const lines = allocated.get(meal.id)!.filter((line) => !line.optional && !isShort(line));
    const lots = byId(lines.flatMap(({ takes }) => takes.map(({ lot }) => lot)));
    const rests: Rest[] = [];
    for (const lot of lots.values()) {
      if (lot.amount === null || lot.product_id === null || lot.place === "freezer") {
        continue;
      }
      const soon = planned.filter(({ date }) => date <= addDays(meal.date, DAYS));
      const users = soon.filter((other) => takenBy(other, lot) > TINY);
      // The allocated meals are in the order in which they are eaten.
      const order = [...allocated.keys()];
      const last = Math.max(...users.map(({ id }) => order.indexOf(id)));
      if (order[last] !== meal.id) {
        continue;
      }
      const left = lot.amount - users.reduce((sum, other) => sum + takenBy(other, lot), 0);
      const product = productOf(lot, products);
      const amount = openPart(lot, product, left, takenBy(meal, lot, lines));
      if (amount > 0) {
        rests.push({ lot, product, amount });
      }
    }
    if (rests.length) {
      result.set(meal.id, rests);
    }
  }
  return result;
}

/** The same for one meal, that can be of yesterday. */
export function restsOf(meal: Meal, cookbook: CookbookRows): Rest[] {
  const meals = cookbook.meals.filter(
    (other) => other.id === meal.id || (!other.cooked && other.date >= today()),
  );
  return findRests(meals, allocate(meals, cookbook), byId(cookbook.products)).get(meal.id) ?? [];
}
