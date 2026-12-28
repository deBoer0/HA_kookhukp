import { expect, test } from "vitest";
import { allocate } from "./allocation";
import { byId, type CookbookRows, type Lot, type Meal, type Product, type Recipe } from "./model";
import { findRests } from "./rests";

const product = (id: string, unit: string, values: Partial<Product> = {}) =>
  ({ id, name: id, unit, units: [], substitutes: [], ...values }) as Product;
const lot = (product_id: string, amount: number, values: Partial<Lot> = {}) =>
  ({
    ...{ id: product_id, product_id, amount, size: null, place: "fridge", opened: false },
    ...{ best_before: null, added_at: 0, ...values },
  }) as Lot;
const recipe = (id: string, needs: [string, number, string][]) =>
  ({
    id,
    servings: 2,
    ingredients: needs.map(([product_id, amount, unit]) => ({
      ...{ product_id, amount, unit, note: "", optional: false },
    })),
  }) as unknown as Recipe;
const meal = (recipe_id: string, day: number) =>
  ({
    ...{ id: `${recipe_id}${day}`, recipe_id, date: `2026-12-${day}`, slot: "dinner" },
    ...{ servings: 2, cooked: false },
  }) as Meal;

const products = [
  product("prei", "stuks"),
  product("room", "ml"),
  product("melk", "ml"),
  product("rijst", "g"),
  product("mosterd", "g", { opened_days: 0 }),
];
const recipes = [
  recipe("noodles", [["prei", 0.5, "stuks"]]),
  recipe("pasta", [
    ["room", 150, "ml"],
    ["melk", 50, "ml"],
    ["rijst", 300, "g"],
    ["mosterd", 100, "g"],
  ]),
];

function rests(meals: Meal[], stock: Lot[]) {
  const allocated = allocate(meals, { products, recipes, stock } as unknown as CookbookRows);
  return Object.fromEntries(
    [...findRests(meals, allocated, byId(products))].map(([id, rows]) => [
      id,
      rows.map((row) => [row.product.id, row.amount]),
    ]),
  );
}

test("half a leek is left if no other meal needs it this week", () => {
  const leek = [lot("prei", 1, { place: "pantry" })];
  expect(rests([meal("noodles", 10)], leek)).toEqual({ noodles10: [["prei", 0.5]] });
  expect(rests([meal("noodles", 10), meal("noodles", 14)], leek)).toEqual({});
  expect(rests([meal("noodles", 10), meal("noodles", 20)], leek)).toEqual({
    noodles10: [["prei", 0.5]],
  });
  // Three leeks: the two that are whole stay good.
  expect(rests([meal("noodles", 10)], [lot("prei", 3)])).toEqual({ noodles10: [["prei", 0.5]] });
  expect(rests([meal("noodles", 10)], [lot("prei", 1, { place: "freezer" })])).toEqual({});
});

test("only small rests of open packs in the refrigerator count", () => {
  const stock = [
    lot("room", 500, { size: 250 }),
    lot("melk", 1000, { size: 1000 }),
    lot("rijst", 400, { size: 400, place: "pantry" }),
    lot("mosterd", 150, { size: 150 }),
  ];
  expect(rests([meal("pasta", 10)], stock)).toEqual({ pasta10: [["room", 100]] });
});
