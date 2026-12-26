/** What can be made with what is in the house and not needed for another meal. */

import { allocate, findThaws, type Line, type Thaw } from "./allocation";
import { daysBetween, toDay } from "./dates";
import {
  byId,
  byName,
  kindsOf,
  type CookbookRows,
  type Lot,
  type Meal,
  type Recipe,
} from "./model";
import { isShort } from "./needs";
import { mainIdOf, usualVariant } from "./variants";

export interface Suggestion {
  recipe: Recipe;
  /** How many ingredients there are, and how many of those are in the house. */
  total: number;
  present: number;
  /** Names of the products that are not there, or "meer rijst" if it is not enough. */
  missing: string[];
  /** Between 0 and 1. */
  score: number;
  /** What cannot be out of the freezer in time. */
  tooLate: Thaw | null;
}

/** Below this, most of it still has to be bought. */
const ENOUGH = 0.5;
/** Do not suggest what is on the table within so many days. */
const DAYS_APART = 7;
/** A missing spoon of spices matters less than missing chicken. */
const SPOONS = ["tl", "el", "snuf", "scheut"];
const SPOON_WEIGHT = 0.25;

/** What the other meals leave. */
function leftOver(meals: Meal[], cookbook: CookbookRows): Lot[] {
  const left = new Map(cookbook.stock.map((lot) => [lot.id, lot.amount]));
  for (const { takes } of [...allocate(meals, cookbook).values()].flat()) {
    for (const { lot, amount } of takes) {
      const before = left.get(lot.id) ?? null;
      if (before !== null && amount !== null) {
        left.set(lot.id, before - amount);
      }
    }
  }
  return cookbook.stock
    .map((lot) => ({ ...lot, amount: left.get(lot.id)! }))
    .filter(({ amount }) => amount === null || amount > 1e-6);
}

const share = ({ needed, missing, takes }: Line) =>
  needed && missing !== null ? 1 - missing / needed : takes.length ? 1 : 0;

/** The best ones first. The number of servings depends on the recipe if nobody chose it. */
export function suggest(
  cookbook: CookbookRows,
  moment: Pick<Meal, "id" | "date" | "slot">,
  servingsOf: (recipe: Recipe) => number,
  now = new Date(),
): Suggestion[] {
  const { recipes, meals } = cookbook;
  const recipesById = byId(recipes);
  const others = meals.filter((meal) => meal.id !== moment.id);
  const ahead = others.filter((meal) => !meal.cooked && meal.date >= toDay(now));
  const stock = leftOver(ahead, cookbook);

  const planned = new Set(others.map((meal) => meal.recipe_id));
  const familyIn = (rows: Meal[]) =>
    new Set(
      rows.flatMap(({ recipe_id }) => {
        const recipe = recipesById.get(recipe_id ?? "");
        return recipe ? mainIdOf(recipe) : [];
      }),
    );
  const near = familyIn(
    others.filter((meal) => Math.abs(daysBetween(meal.date, moment.date)) < DAYS_APART),
  );
  // Pasta sauce is not a meal, unless somebody planned it as one.
  const parts = new Set(
    recipes.flatMap(({ ingredients }) => ingredients.map((line) => line.part_id ?? null)),
  );

  const best = new Map<string, Suggestion>();
  for (const recipe of recipes) {
    const family = mainIdOf(recipe);
    if (
      !kindsOf(recipe).includes(moment.slot) ||
      near.has(family) ||
      (parts.has(recipe.id) && !planned.has(recipe.id))
    ) {
      continue;
    }
    const meal: Meal = {
      ...moment,
      recipe_id: recipe.id,
      name: recipe.name,
      servings: servingsOf(recipe),
      listed: false,
      cooked: false,
      removed: false,
      rev: 0,
    };
    // Nobody goes to the shop for a bit of salt.
    const lines = allocate([meal], { ...cookbook, stock })
      .get(meal.id)!
      .filter(
        ({ product, ingredient, optional }) =>
          !optional && !product.always_there && ingredient.amount !== null,
      );
    const weightOf = ({ ingredient }: Line) =>
      SPOONS.includes(ingredient.unit) ? SPOON_WEIGHT : 1;
    const weight = lines.reduce((sum, line) => sum + weightOf(line), 0);
    const score = lines.reduce((sum, line) => sum + weightOf(line) * share(line), 0) / weight;
    // Without ingredients there is no score.
    if (!(score >= ENOUGH)) {
      continue;
    }
    const short = lines.filter(isShort);
    const [thaw] = findThaws({ ...cookbook, stock, meals: [meal] }, now);
    const suggestion: Suggestion = {
      recipe,
      total: lines.length,
      present: lines.length - short.length,
      missing: [
        ...new Set(
          short.map(({ product, takes }) => (takes.length ? `meer ${product.name}` : product.name)),
        ),
      ],
      score,
      tooLate: thaw && thaw.latest <= now ? thaw : null,
    };
    const other = best.get(family);
    const order = other ? compare(suggestion, other) : -1;
    if (order < 0 || (order === 0 && usualVariant(recipe, recipes, meals).id === recipe.id)) {
      best.set(family, suggestion);
    }
  }
  return [...best.values()].sort((a, b) => compare(a, b) || byName(a.recipe, b.recipe));
}

const compare = (a: Suggestion, b: Suggestion) =>
  Number(a.tooLate !== null) - Number(b.tooLate !== null) ||
  b.score - a.score ||
  a.missing.length - b.missing.length;
