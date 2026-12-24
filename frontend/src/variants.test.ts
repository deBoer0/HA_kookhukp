import { expect, test } from "vitest";
import type { Meal, Recipe } from "./model";
import { familyOf, mainRecipes, usualVariant } from "./variants";

const recipe = (id: string, rev: number, variant_of: string | null = null) =>
  ({ id, name: id, rev, variant_of }) as Recipe;
const meal = (recipe_id: string, date: string) => ({ recipe_id, date }) as Meal;

const beef = recipe("ossenhaas", 9);
const chicken = recipe("kip", 3, "ossenhaas");
const tofu = recipe("tofu", 5, "ossenhaas");
const soup = recipe("soep", 1);
const all = [tofu, soup, chicken, beef];

test("a recipe and its variants belong together", () => {
  expect(familyOf(chicken, all)).toEqual([beef, chicken, tofu]);
  expect(familyOf(soup, all)).toEqual([soup]);
  expect(mainRecipes(all)).toEqual([soup, beef]);
  // Without the main recipe they can still be found.
  expect(mainRecipes([tofu, soup])).toEqual([tofu, soup]);
});

test("the variant that was planned last is the usual one", () => {
  expect(usualVariant(soup, all, [])).toBe(soup);
  expect(usualVariant(beef, all, [])).toBe(tofu);
  expect(usualVariant(beef, all, [meal("soep", "2026-12-25")])).toBe(tofu);
  const meals = [meal("kip", "2026-12-24"), meal("tofu", "2026-12-20")];
  expect(usualVariant(beef, all, meals)).toBe(chicken);
  expect(usualVariant(beef, all, [...meals, meal("ossenhaas", "2026-12-26")])).toBe(beef);
});
