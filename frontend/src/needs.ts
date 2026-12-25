import type { Line } from "./allocation";
import { convert, formatAmount, formatSize, type Purchase, purchase } from "./amounts";
import type { Meal, Product, Recipe } from "./model";
import { ingredientsOf } from "./parts";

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
    return size === null
      ? { quantity: "", count: null, size: null }
      : purchase(1, size, product.unit);
  }
  if (size !== null) {
    return purchase(roundUp(total / size + packages), size, product.unit);
  }
  if (total === 0 || product.unit === "stuks") {
    return purchase(roundUp(total + packages), null, product.unit);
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
    total > 0 && formatSize(rounded, product.unit),
    packages > 0 &&
      `${formatAmount(packages, "stuks")} ${packages > 1 ? "verpakkingen" : "verpakking"}`,
    ...loose,
  ]
    .filter(Boolean)
    .join(" + ");
}
