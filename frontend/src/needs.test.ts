import { expect, test } from "vitest";
import { allocateInOrder } from "./allocation";
import type { BaseUnit } from "./amounts";
import { byId, type Ingredient, type Lot, type Meal, type Product, type Recipe } from "./model";
import { collectNeeds, findDoubts, formatNeed, inSpoons, isToShop, suggestPurchase } from "./needs";

const product = (id: string, unit: BaseUnit, sizes: number[] = [], last: number | null = null) =>
  ({
    id,
    name: id,
    unit,
    units: sizes.map((amount) => ({ name: "", amount })),
    last_size: last,
    aliases: [],
    substitutes: [],
    teaspoon: null,
    always_there: false,
    counted: true,
    reorder: "never",
    minimum: null,
    thaw_hours: null,
    opened_days: null,
    last_place: null,
    shop_id: null,
    shop_position: null,
    removed: false,
    rev: 1,
  }) satisfies Product;

const line = (product_id: string, amount: number | null, unit = "g", optional = false) =>
  ({ product_id, amount, unit, note: "", optional }) satisfies Ingredient;

const recipe = (id: string, ingredients: Ingredient[]) =>
  ({
    id,
    name: id,
    servings: 4,
    minutes: null,
    method: "",
    source: "",
    ingredients,
    added_by: null,
    changed_by: null,
    removed: false,
    rev: 1,
  }) satisfies Recipe;

const meal = (recipe_id: string | null, servings = 4) =>
  ({
    id: `${recipe_id}${servings}`,
    date: "2026-12-24",
    slot: "dinner",
    recipe_id,
    name: "",
    servings,
    listed: false,
    cooked: false,
    removed: false,
    rev: 1,
  }) satisfies Meal;

const buy = (products: Product[], recipes: Recipe[], meals: Meal[]) =>
  collectNeeds(meals, byId(recipes), byId(products)).map((need) => ({
    text: formatNeed(need),
    buy: suggestPurchase(need).quantity,
    meals: need.meals,
    likely: need.likely,
  }));

test("adds up the meals and rounds up to whole packs", () => {
  const pasta = [product("pasta", "g", [500])];
  const recipes = [recipe("a", [line("pasta", 0.5, "kg")]), recipe("b", [line("pasta", 300)])];
  expect(buy(pasta, recipes, [meal("a"), meal("b", 2), meal(null)])).toEqual([
    { text: "650 g", buy: "2 × 500 g", meals: ["a", "b"], likely: true },
  ]);
  // Exactly one pack, in spite of thirds that cannot be stored exactly.
  const third = [recipe("a", [line("pasta", 500 / 3)])];
  expect(buy(pasta, third, [meal("a"), meal("a"), meal("a")])[0]?.buy).toBe("500 g");
});

test("prefers the size that was chosen last", () => {
  const recipes = [recipe("saus", [line("pindakaas", 200)])];
  const sizes = [product("pindakaas", "g", [350, 600], 600)];
  expect(buy(sizes, recipes, [meal("saus")])[0]?.buy).toBe("600 g");
});

test("without a known size it tells how much is needed", () => {
  const recipes = [recipe("a", [line("gehakt", 500), line("ui", 1, "stuks")])];
  const products = [product("gehakt", "g"), product("ui", "stuks")];
  expect(buy(products, recipes, [meal("a", 6)]).map((row) => row.buy)).toEqual(["750 g", "2"]);
});

test("a package without a size counts as one of the usual size", () => {
  const recipes = [recipe("a", [line("tomaat", 2, "blik")])];
  expect(buy([product("tomaat", "g", [400])], recipes, [meal("a")])[0]?.buy).toBe("2 × 400 g");
  expect(buy([product("tomaat", "g")], recipes, [meal("a")])[0]?.buy).toBe("2");
  const named = { ...product("tomaat", "g"), units: [{ name: "blik", amount: 400 }] };
  expect(buy([named], recipes, [meal("a")])[0]).toMatchObject({ text: "800 g", buy: "2 × 400 g" });
});

test("buys garlic by the bulb and uses it by the clove", () => {
  const recipes = [
    recipe("a", [line("knoflook", 3, "teen")]),
    recipe("b", [line("knoflook", 1, "bol")]),
  ];
  const garlic = [product("knoflook", "stuks", [8])];
  expect(buy(garlic, recipes, [meal("a")])[0]).toMatchObject({ text: "3 stuks", buy: "8 stuks" });
  expect(buy(garlic, recipes, [meal("a"), meal("b")])[0]?.buy).toBe("2 × 8 stuks");
  const named = [{ ...garlic[0]!, units: [{ name: "bol", amount: 8 }] }];
  expect(buy(named, recipes, [meal("a")])[0]).toMatchObject({ text: "3 tenen", buy: "1 bol" });
  expect(buy(named, recipes, [meal("a"), meal("b")])[0]).toMatchObject({
    text: "11 tenen",
    buy: "2 bollen",
  });
});

test("does not expect you to buy a pinch of salt or what may be left out", () => {
  const recipes = [
    recipe("a", [line("zout", null, ""), line("kaas", 50, "g", true), line("knoflook", 2, "teen")]),
  ];
  const products = [product("zout", "g"), product("kaas", "g"), product("knoflook", "stuks")];
  expect(buy(products, recipes, [meal("a")])).toEqual([
    { text: "", buy: "", meals: ["a"], likely: false },
    { text: "50 g", buy: "50 g", meals: ["a"], likely: false },
    { text: "2 tenen", buy: "", meals: ["a"], likely: true },
  ]);
});

test("leaves out what is in the house", () => {
  const products = [product("pasta", "g", [500]), product("ui", "stuks"), product("zout", "g")];
  const recipes = [
    recipe("a", [line("pasta", 800), line("ui", 2, "stuks"), line("zout", 1, "snuf")]),
  ];
  const lot = (product_id: string, amount: number | null) =>
    ({ id: product_id, product_id, amount, size: null, place: "pantry" }) as Lot;
  const stock = [lot("pasta", 400), lot("ui", 2), lot("zout", null)];
  const allocated = allocateInOrder([meal("a")], recipes, products, stock);
  const needs = collectNeeds([meal("a")], byId(recipes), byId(products), allocated);
  expect(needs.map((need) => [formatNeed(need), need.likely])).toEqual([
    ["400 g", true],
    ["", false],
    ["", false],
  ]);
});

test("a meal without a recipe needs its own products, also without an amount", () => {
  const products = [product("rollade", "stuks"), product("kool", "g", [450]), product("ui", "g")];
  const own = {
    ...meal(null),
    name: "Zondag",
    ingredients: [line("rollade", 1, "stuks"), line("kool", null, ""), line("ui", 9, "g", true)],
  };
  const needs = collectNeeds([own], byId<Recipe>([]), byId(products));
  expect(needs.map((need) => [need.product.id, need.total, need.likely, need.meals])).toEqual([
    ["rollade", 1, true, ["Zondag"]],
    ["kool", 0, true, ["Zondag"]],
    ["ui", 9, false, ["Zondag"]],
  ]);
  expect(suggestPurchase(needs[1]!)).toEqual({ quantity: "450 g", count: 1, size: 450 });
});

test("asks to look when there is just enough of an estimate", () => {
  const garlic = { ...product("knoflook", "stuks"), units: [{ name: "bol", amount: 8 }] };
  const rice = product("rijst", "g", [1000]);
  const lot = (product_id: string, size: number, amount: number, opened: boolean) =>
    ({ id: product_id, product_id, size, amount, opened, place: "pantry" }) as Lot;
  const recipes = [recipe("a", [line("knoflook", 2, "teen"), line("rijst", 500)])];
  const doubts = (stock: Lot[]) =>
    findDoubts(allocateInOrder([meal("a")], recipes, [garlic, rice], stock), stock).map(
      ({ product, taken, total }) => [product.id, taken, total],
    );
  expect(doubts([lot("knoflook", 8, 4, true)])).toEqual([["knoflook", 2, 4]]);
  expect(doubts([lot("knoflook", 8, 5, true)])).toEqual([]);
  // Not enough: that goes on the list anyway.
  expect(doubts([lot("knoflook", 8, 1, true)])).toEqual([]);
  // A closed pack is no estimate, an open one is.
  expect(doubts([lot("rijst", 1000, 1000, false)])).toEqual([]);
  expect(doubts([lot("rijst", 1000, 600, true)])).toEqual([["rijst", 500, 600]]);
});

test("does not ask to look while there is plenty", () => {
  const curry = { ...product("kerrie", "g", [40]), teaspoon: 2.5 };
  const recipes = [recipe("a", [line("kerrie", 1, "el")])];
  const doubts = (amount: number) => {
    const stock = [
      { id: "k", product_id: "kerrie", size: 40, amount, opened: true, place: "pantry" } as Lot,
    ];
    return findDoubts(
      allocateInOrder([meal("a"), { ...meal("a"), id: "b" }], recipes, [curry], stock),
      stock,
    );
  };
  // Both meals together need 15 g.
  expect(doubts(30)).toEqual([]);
  expect(doubts(20)).toMatchObject([{ taken: 15, total: 20, meals: ["a4", "b"] }]);
});

test("asks to look when a quarter of a pack makes the difference", () => {
  const recipes = [recipe("a", [line("pindakaas", 200)])];
  const doubts = (...amounts: number[]) => {
    const stock = amounts.map(
      (amount, index) =>
        ({ id: `${index}`, product_id: "pindakaas", size: 600, amount, opened: true }) as Lot,
    );
    const products = [product("pindakaas", "g", [600])];
    return findDoubts(allocateInOrder([meal("a")], recipes, products, stock), stock).length;
  };
  expect(doubts(300)).toBe(1);
  expect(doubts(350)).toBe(1);
  expect(doubts(360)).toBe(0);
  expect(doubts(300, 300)).toBe(0);
});

test("an amount in spoons", () => {
  const curry = { ...product("kerrie", "g"), teaspoon: 2.5 };
  expect(inSpoons(15, curry)).toBe("2 el");
  expect(inSpoons(8.33, curry)).toBe("1 el");
  expect(inSpoons(2.5, curry)).toBe("1 tl");
  expect(inSpoons(15, product("rijst", "g"))).toBeNull();
});

test("no shopping for what is cooked, on the list or in the past", () => {
  const day = "2026-12-24";
  const open = { ...meal("a"), listed: false, cooked: false };
  expect(isToShop(open, day)).toBe(true);
  expect(isToShop({ ...open, cooked: true }, day)).toBe(false);
  expect(isToShop({ ...open, listed: true }, day)).toBe(false);
  expect(isToShop(open, "2026-12-25")).toBe(false);
});
