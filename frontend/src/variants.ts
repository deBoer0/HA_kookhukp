/** Recipes that are a variant of another one, such as noodles with chicken instead of beef. */

import { byName, kindsOf, type Kind, type Meal, type Recipe } from "./model";

/** The id of the main recipe. */
export const mainIdOf = (recipe: Recipe) => recipe.variant_of ?? recipe.id;

/** The recipe with all its variants, the main one first. */
export const familyOf = (recipe: Recipe, recipes: Recipe[]): Recipe[] =>
  recipes
    .filter((other) => mainIdOf(other) === mainIdOf(recipe))
    .sort((a, b) => Number(Boolean(a.variant_of)) - Number(Boolean(b.variant_of)) || byName(a, b));

/** Leave out variants, unless their main recipe was removed. */
export function mainRecipes(recipes: Recipe[]): Recipe[] {
  const ids = new Set(recipes.map((recipe) => recipe.id));
  return recipes.filter((recipe) => !recipe.variant_of || !ids.has(recipe.variant_of));
}

/** Whether the recipe, or a variant of it, is for this meal, or a sauce. */
export const isFor = (recipe: Recipe, kind: Kind, recipes: Recipe[]) =>
  familyOf(recipe, recipes).some((other) => kindsOf(other).includes(kind));

/** The variant that was planned last, or else the newest: it was made for a reason. */
export function usualVariant(recipe: Recipe, recipes: Recipe[], meals: Meal[]): Recipe {
  const family = familyOf(recipe, recipes);
  const planned = meals
    .filter((meal) => family.some((other) => other.id === meal.recipe_id))
    .reduce<Meal | null>((last, meal) => (last && last.date > meal.date ? last : meal), null);
  return (
    family.find((other) => other.id === planned?.recipe_id) ??
    family.reduce((newest, other) =>
      other.variant_of && (!newest.variant_of || other.rev > newest.rev) ? other : newest,
    )
  );
}
