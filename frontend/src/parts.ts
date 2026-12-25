/** Recipes that are part of another recipe, such as pasta sauce. */

import type { Ingredient, Meal, Recipe } from "./model";

export interface FlatIngredient {
  ingredient: Ingredient;
  /** For its amount. */
  factor: number;
  /** Also when the whole part may be left out. */
  optional: boolean;
}

/** The products of a recipe, also those of the recipes in it. */
export function flatten(
  recipe: Recipe,
  factor: number,
  recipes: ReadonlyMap<string, Recipe>,
  optional = false,
): FlatIngredient[] {
  return recipe.ingredients.flatMap((ingredient) => {
    const maySkip = optional || ingredient.optional;
    if (!ingredient.part_id) {
      return { ingredient, factor, optional: maySkip };
    }
    const part = recipes.get(ingredient.part_id);
    const servings = (ingredient.amount ?? 0) * factor;
    return part ? flatten(part, servings / part.servings, recipes, maySkip) : [];
  });
}

/** What a meal needs: that of its recipe, or what was chosen for a meal without one. */
export function ingredientsOf(
  meal: Meal,
  recipes: ReadonlyMap<string, Recipe>,
): (FlatIngredient & {
  /** Without an amount in a recipe it is a bit of salt, which nobody goes to the shop for. */
  pinch: boolean;
})[] {
  const recipe = recipes.get(meal.recipe_id ?? "");
  const flat = recipe
    ? flatten(recipe, meal.servings / recipe.servings, recipes)
    : (meal.ingredients ?? []).map((ingredient) => ({
        ingredient,
        factor: 1,
        optional: ingredient.optional,
      }));
  return flat.map((line) => ({
    ...line,
    pinch: recipe !== undefined && line.ingredient.amount === null,
  }));
}

/** Whether we know what a meal needs. */
export const hasProducts = (meal: Meal) => Boolean(meal.recipe_id || meal.ingredients?.length);

/** Whether the recipe is, or contains, the one with this id. */
export const contains = (
  recipe: Recipe,
  id: string,
  recipes: ReadonlyMap<string, Recipe>,
): boolean =>
  recipe.id === id ||
  recipe.ingredients.some((line) => {
    const part = line.part_id && recipes.get(line.part_id);
    return part && contains(part, id, recipes);
  });
