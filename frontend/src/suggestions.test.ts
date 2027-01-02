import { expect, test } from "vitest";
import type { CookbookRows, Ingredient, Lot, Meal, Product, Recipe } from "./model";
import { readyToEat, suggest } from "./suggestions";

const NOW = new Date("2026-12-24T12:00:00");
const MOMENT = { id: "nieuw", date: "2026-12-24", slot: "dinner" } as const;

const product = (id: string, values: Partial<Product> = {}) =>
  ({ id, name: id, unit: "g", units: [], substitutes: [], thaw_hours: null, ...values }) as Product;
const line = (product_id: string, amount: number | null = 100, values = {}) =>
  ({ product_id, amount, unit: "g", note: "", optional: false, ...values }) as Ingredient;
const recipe = (id: string, ingredients: Ingredient[], values: Partial<Recipe> = {}) =>
  ({ id, name: id, servings: 2, ingredients, rev: 1, ...values }) as Recipe;
const lot = (product_id: string, amount: number | null = 100, values: Partial<Lot> = {}) =>
  ({ id: product_id, product_id, amount, size: null, place: "fridge", ...values }) as Lot;
const meal = (recipe_id: string, date: string) =>
  ({ id: date, recipe_id, date, slot: "dinner", servings: 2, cooked: false }) as Meal;

function results(rows: Partial<CookbookRows>) {
  const products = ["rijst", "kip", "ui", "komijn", "prei"].map((id) => product(id));
  const cookbook = { products, recipes: [], meals: [], stock: [], weekly: [], shops: [], settings: [], barcodes: [] };
  return suggest({ ...cookbook, ...rows }, MOMENT, (row) => row.servings, NOW);
}
const names = (rows: Partial<CookbookRows>) => results(rows).map((row) => row.recipe.id);

test("the recipe that lacks the least comes first", () => {
  const recipes = [
    recipe("half", [line("rijst"), line("prei")]),
    recipe("weinig", [line("rijst"), line("prei"), line("ui")]),
    recipe("alles", [
      line("rijst"),
      line("kip"),
      line("prei", null),
      line("ui", 1, { optional: true }),
    ]),
    recipe("leeg", []),
  ];
  const found = results({ recipes, stock: [lot("rijst"), lot("kip", null)] });
  expect(found.map((row) => [row.recipe.id, row.present, row.total, row.missing])).toEqual([
    ["alles", 2, 2, []],
    ["half", 1, 2, ["prei"]],
  ]);
});

test("a spoon of spices matters less, and part of an amount counts", () => {
  const spoon = line("komijn", 1, { unit: "tl" });
  const recipes = [
    recipe("zonder kip", [line("rijst"), line("kip")]),
    recipe("zonder komijn", [line("rijst"), spoon]),
    recipe("te weinig", [line("rijst", 125)]),
  ];
  const found = results({ recipes, stock: [lot("rijst")] });
  expect(found.map((row) => row.recipe.id)).toEqual(["te weinig", "zonder komijn", "zonder kip"]);
  expect(found[0]?.missing).toEqual(["meer rijst"]);
});

test("what another meal needs is not available", () => {
  const recipes = [recipe("a", [line("rijst")]), recipe("b", [line("rijst")])];
  const stock = [lot("rijst", 150)];
  expect(names({ recipes, stock })).toEqual(["a", "b"]);
  // Too long ago or too far away to be the same dish again, but it still needs the rice.
  const [found] = results({ recipes, stock, meals: [meal("a", "2027-01-05")] });
  expect(found?.missing).toEqual(["meer rijst"]);
  expect(names({ recipes, stock: [lot("rijst", 200)], meals: [meal("a", "2026-12-27")] })).toEqual([
    "b",
  ]);
  expect(names({ recipes, stock, meals: [meal("a", "2026-12-10")] })).toEqual(["a", "b"]);
});

test("of a recipe and its variants the best one is shown", () => {
  const recipes = [
    recipe("prei", [line("rijst"), line("prei")]),
    recipe("kip", [line("rijst"), line("kip")], { variant_of: "prei" }),
  ];
  expect(names({ recipes, stock: [lot("rijst"), lot("kip")] })).toEqual(["kip"]);
  expect(names({ recipes, stock: [lot("rijst"), lot("prei")] })).toEqual(["prei"]);
});

test("a part is only suggested if it was a meal before", () => {
  const recipes = [
    recipe("saus", [line("ui")]),
    recipe("pasta", [line("", 2, { product_id: null, part_id: "saus", unit: "porties" })]),
  ];
  const stock = [lot("ui")];
  expect(names({ recipes, stock })).toEqual(["pasta"]);
  expect(names({ recipes, stock, meals: [meal("saus", "2026-12-01")] })).toEqual(["pasta", "saus"]);
});

test("what cannot thaw in time comes last", () => {
  const recipes = [recipe("kip", [line("kip")]), recipe("prei", [line("prei"), line("ui")])];
  const stock = [lot("kip", 100, { place: "freezer" }), lot("prei")];
  const found = results({ recipes, stock });
  expect(found.map((row) => [row.recipe.id, row.tooLate !== null])).toEqual([
    ["prei", false],
    ["kip", true],
  ]);
});

test("only recipes for this meal are suggested", () => {
  const recipes = [
    recipe("ontbijt", [line("ui")], { kinds: ["breakfast"] }),
    recipe("beide", [line("ui")], { kinds: ["lunch", "dinner"] }),
    recipe("van vroeger", [line("ui")]),
    recipe("kaassaus", [line("ui")], { kinds: ["sauce"] }),
  ];
  expect(names({ recipes, stock: [lot("ui")] })).toEqual(["beide", "van vroeger"]);
});

test("leftovers of the same name go together, without what another meal takes", () => {
  const left = (id: string, name: string, amount: number | null, values: Partial<Lot> = {}) =>
    lot(id, amount, { product_id: null, name, ...values });
  const cookbook = {
    ...{ products: [], recipes: [], weekly: [], shops: [], settings: [], barcodes: [] },
    stock: [
      left("a", "Soep", 3, { place: "freezer", best_before: "2027-03-01" }),
      left("b", "soep", 1, { best_before: "2026-12-26" }),
      left("c", "Nasi", 2, { best_before: null }),
      left("d", "Lasagne", 1, { best_before: "2026-12-25" }),
      lot("rijst"),
    ],
    meals: [
      { ...meal("", "2026-12-24"), recipe_id: null, name: "Nasi", leftover: true },
      { ...meal("", "2026-12-25"), recipe_id: null, name: "Soep", leftover: true },
    ],
  } as CookbookRows;
  expect(readyToEat(cookbook, "2026-12-24", NOW)).toEqual([
    { name: "Lasagne", amount: 1, places: ["fridge"], best_before: "2026-12-25" },
    { name: "Soep", amount: 2, places: ["freezer"], best_before: "2027-03-01" },
    { name: "Nasi", amount: 2, places: ["fridge"], best_before: null },
  ]);
});
