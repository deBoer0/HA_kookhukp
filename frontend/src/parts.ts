/** Recipes that are part of another recipe, such as pasta sauce. */

import type { Ingredient, Recipe } from "./model";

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
