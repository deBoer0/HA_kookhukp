import type { Line } from "./allocation";
import { convert, formatAmount, formatStock, isInCloves, type Purchase, purchase } from "./amounts";
import { today } from "./dates";
import type { Lot, Meal, Product, Recipe } from "./model";
import { ingredientsOf } from "./parts";

/** Whether the shopping still has to be done. For a cooked meal, everything was there. */
export const isToShop = ({ listed, cooked, date }: Meal, day = today()) =>
  !listed && !cooked && date >= day;

/** What the chosen meals need of one product. */
export interface Need {
  product: Product;
  /** In the unit of the product. */
  total: number;
  /** Packages of which the recipe does not say how much is in it. */
  packages: number;
  /** Amounts that we cannot count, such as 2 tenen. */
  loose: string[];
  /** Names of the meals. */
  meals: string[];
  /** Whether it probably has to be bought: not for a pinch of salt. */
  likely: boolean;
}

export function collectNeeds(
  meals: Meal[],
  recipes: ReadonlyMap<string, Recipe>,
  products: ReadonlyMap<string, Product>,
  /** Leave out what is in the house. */
  allocated?: ReadonlyMap<string, Line[]>,
): Need[] {
  const needs = new Map<string, Need>();
  for (const meal of meals) {
    const recipe = meal.recipe_id ? recipes.get(meal.recipe_id) : undefined;
    const name = recipe?.name ?? meal.name;
    const ingredients = ingredientsOf(meal, recipes);
    for (const [index, { ingredient: line, factor, optional, pinch }] of ingredients.entries()) {
      const product = products.get(line.product_id ?? "");
      if (!product || product.always_there) {
        continue;
      }
      const need: Need = needs.get(product.id) ?? {
        product,
        total: 0,
        packages: 0,
        loose: [],
        meals: [],
        likely: false,
      };
      needs.set(product.id, need);
      if (!need.meals.includes(name)) {
        need.meals.push(name);
      }
      if (pinch) {
        continue;
      }
      const stock = allocated?.get(meal.id)?.find((other) => other.index === index);
      if (stock && !isShort(stock)) {
        continue;
      }
      need.likely ||= !optional;
      if (line.amount === null) {
        continue;
      }
      const converted = convert(line.amount * factor, line.unit, product);
      if (stock?.missing) {
        need.total += stock.missing;
      } else if (converted.type === "amount") {
        need.total += converted.value;
      } else if (converted.type === "packages") {
        need.packages += converted.value;
      } else {
        need.loose.push(formatAmount(line.amount, line.unit, factor));
      }
    }
  }
  return [...needs.values()];
}

/** Whether there is not enough in the house. */
export const isShort = ({ missing, takes }: Line) =>
  missing === null ? takes.length === 0 : missing > 1e-6;

export interface Doubt {
  product: Product;
  /** What the meals take, and what there should be. */
  taken: number;
  total: number;
  lots: Lot[];
  /** The ids of the meals that take it. */
  meals: string[];
}

/** Up to how many times what is needed we ask to look. */
const DOUBT_CLOVES = 2;
const DOUBT_OPEN_PACK = 1.5;
/**
 * Someone says of an open pack that it is about half full, and that can be a quarter of
 * the pack beside the truth. Up to twice what is needed we ask if that would matter.
 */
const DOUBT_LEVEL = 2;
const LEVEL = 1 / 4;

/**
 * Products of which there is just enough, while nobody knows exactly how much
 * there is: an open pack is an estimate, and one bulb has more cloves than another.
 */
export function findDoubts(allocated: ReadonlyMap<string, Line[]>, stock: Lot[]): Doubt[] {
  const taken = new Map<string, number>();
  const meals = new Map<string, string[]>();
  const products = new Map<string, Product>();
  const short = new Set<string>();
  const lines = [...allocated].flatMap(([meal, own]) => own.map((line) => ({ meal, line })));
  for (const { meal, line } of lines) {
    if (line.optional) {
      continue;
    }
    products.set(line.product.id, line.product);
    if (isShort(line)) {
      short.add(line.product.id);
    }
    for (const { lot, amount } of line.takes) {
      taken.set(lot.product_id!, (taken.get(lot.product_id!) ?? 0) + (amount ?? 0));
      const takers = meals.get(lot.product_id!) ?? [];
      meals.set(lot.product_id!, takers.includes(meal) ? takers : [...takers, meal]);
    }
  }
  return [...products.values()].flatMap((product) => {
    const lots = stock.filter((lot) => lot.product_id === product.id);
    const used = taken.get(product.id) ?? 0;
    const isEstimate = isInCloves(product) || lots.some((lot) => lot.opened);
    if (short.has(product.id) || used === 0 || !isEstimate) {
      return [];
    }
    if (lots.some((lot) => lot.amount === null)) {
      return [];
    }
    const total = lots.reduce((sum, lot) => sum + lot.amount!, 0);
    const beside = lots.reduce((sum, lot) => sum + (lot.opened ? (lot.size ?? 0) * LEVEL : 0), 0);
    // With more than this, a wrong estimate does not matter.
    const limit = isInCloves(product)
      ? used * DOUBT_CLOVES
      : Math.max(used * DOUBT_OPEN_PACK, Math.min(used * DOUBT_LEVEL, used + beside));
    return total <= limit + 1e-6
      ? [{ product, taken: used, total, lots, meals: meals.get(product.id) ?? [] }]
      : [];
  });
}

/** The size that was chosen last, or the first one that is known. */
export const usualSize = (product: Product): number | null =>
  product.units.find((unit) => unit.amount === product.last_size)?.amount ??
  product.units[0]?.amount ??
  null;

/** Round up, but not for the tiny differences that calculating leaves behind. */
const roundUp = (value: number) => Math.max(1, Math.ceil(value - 1e-6));

export function suggestPurchase(need: Need): Purchase {
  const { product, total, packages } = need;
  const size = usualSize(product);
  if (total === 0 && packages === 0) {
    return size === null ? { quantity: "", count: null, size: null } : purchase(1, size, product);
  }
  if (size !== null) {
    return purchase(roundUp(total / size + packages), size, product);
  }
  if (total === 0 || product.unit === "stuks") {
    return purchase(roundUp(total + packages), null, product);
  }
  // Without a known size we can only tell how much it has to be. This is not
  // a size to remember: nobody sells 330 g because a recipe needs that.
  return { quantity: formatNeed(need), count: null, size: null };
}

/** Everything that is needed, as text. */
export function formatNeed({ product, total, packages, loose }: Need): string {
  const rounded =
    product.unit === "stuks" ? Math.round(total * 100) / 100 : Math.ceil(total - 1e-6);
  return [
    total > 0 && formatStock(rounded, product),
    packages > 0 &&
      `${formatAmount(packages, "stuks")} ${packages > 1 ? "verpakkingen" : "verpakking"}`,
    ...loose,
  ]
    .filter(Boolean)
    .join(" + ");
}

/** What an amount in grams is in spoons, for what recipes measure that way. */
export function inSpoons(amount: number, { unit, teaspoon }: Product): string | null {
  if (unit !== "g" || !teaspoon) {
    return null;
  }
  const spoons = amount / teaspoon;
  const [count, name] = spoons >= 3 ? [spoons / 3, "el"] : [spoons, "tl"];
  return `${formatAmount(Math.max(0.5, Math.round(count * 2) / 2), "")} ${name}`;
}
