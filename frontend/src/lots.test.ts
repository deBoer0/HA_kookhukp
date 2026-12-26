import { expect, test } from "vitest";
import { byId, type Lot, type Meal, type Product, type StockChange } from "./model";
import {
  applyStockOps,
  changesToTotal,
  readTotal,
  describePacks,
  formatTotal,
  isLastOpened,
  readQuantity,
  toFoundLot,
  toLot,
} from "./lots";

const lot = (values: Partial<Lot> = {}): Lot => ({
  id: "a",
  product_id: "pindakaas",
  size: 350,
  amount: 700,
  opened: false,
  place: "pantry",
  best_before: null,
  thawed_on: null,
  added_at: 0,
  removed: false,
  rev: 1,
  ...values,
});
const meal = { id: "m", cooked: false } as Meal;

const after = (start: Lot, ...changes: StockChange[]) => {
  const ops = changes.map((change, index) => ({ ...change, op_id: String(index) }));
  const { stock, meals } = applyStockOps(byId([start]), byId([meal]), ops);
  return { lots: [...stock.values()], cooked: meals.get("m")!.cooked };
};
const take = (amount: number, opened?: boolean): StockChange => ({
  type: "stock_change",
  id: "a",
  amount,
  opened,
});

/** The same steps as in tests/test_stock.py. */
test("which pack is open follows from what is taken", () => {
  const steps: [number, boolean | undefined, number, boolean][] = [
    [-200, undefined, 500, true],
    [-150, undefined, 350, false],
    [0, true, 350, true],
    [350, undefined, 700, true],
    [-100, undefined, 600, true],
    [100, undefined, 700, false],
    [-9999, undefined, 0, false],
    [200, undefined, 200, true],
  ];
  steps.forEach((_, index) => {
    const done = steps.slice(0, index + 1);
    const [result] = after(lot(), ...done.map(([amount, open]) => take(amount, open))).lots;
    const [, , amount, opened] = done.at(-1)!;
    expect(result).toMatchObject({ amount, opened, removed: amount === 0 });
  });
});

test("a part comes out of the freezer", () => {
  const { lots } = after(lot({ place: "freezer", best_before: "2027-06-01" }), {
    type: "stock_move",
    id: "a",
    new_id: "b",
    amount: 350,
    place: "fridge",
    best_before: null,
  });
  expect(lots).toMatchObject([
    { id: "a", amount: 350, place: "freezer", thawed_on: null },
    { id: "b", amount: 350, place: "fridge", best_before: null },
  ]);
  expect(lots[1]!.thawed_on).not.toBeNull();
});

test("cooking takes the ingredients once, and can be undone", () => {
  const cook = (cooked: boolean): StockChange => ({
    type: "cook",
    id: "m",
    cooked,
    takes: [{ id: "a", amount: 200 }],
  });
  expect(after(lot(), cook(true), cook(true))).toMatchObject({
    lots: [{ amount: 500 }],
    cooked: true,
  });
  expect(after(lot(), cook(true), cook(false))).toMatchObject({
    lots: [{ amount: 700, opened: false }],
    cooked: false,
  });
});

test("what was bought becomes packs, pieces or just something", () => {
  const counted = { unit: "g", counted: true, units: [], last_size: null } as unknown as Product;
  expect(toLot({ quantity: "", count: 2, size: 350 }, counted)).toEqual({ size: 350, amount: 700 });
  expect(toLot({ quantity: "2", count: 2, size: null }, counted).amount).toBeNull();
  expect(toLot({ quantity: "2", count: 2, size: null }, { ...counted, unit: "stuks" })).toEqual({
    size: null,
    amount: 2,
  });
  expect(toLot({ quantity: "", count: 1, size: 350 }, { ...counted, counted: false })).toEqual({
    size: null,
    amount: null,
  });
});

test("knows when the last pack is open", () => {
  expect(describePacks([lot({ amount: 900, size: 350, opened: true }), lot()])).toBe(
    "4 dicht, 1 open",
  );
  expect(isLastOpened([lot({ amount: 250, opened: true })])).toBe(true);
  expect(isLastOpened([lot({ amount: 250, opened: true }), lot()])).toBe(false);
  expect(isLastOpened([lot({ amount: null, size: null })])).toBe(false);
});

test("shows garlic in bulbs until one is open", () => {
  const garlic = { unit: "stuks", units: [{ name: "bol", amount: 8 }] } as unknown as Product;
  const bulbs = lot({ size: 8, amount: 16 });
  expect(formatTotal([bulbs], garlic)).toBe("2 bollen");
  expect(formatTotal([{ ...bulbs, amount: 13, opened: true }], garlic)).toBe("± 13 tenen");
  expect(formatTotal([bulbs, lot({ size: null, amount: 2 })], garlic)).toBe("18 tenen");
});

test("less than a pack is an open one", () => {
  const rice = {
    unit: "g",
    teaspoon: null,
    always_there: false,
    counted: true,
    last_size: 1000,
    units: [
      { name: "", amount: 1000 },
      { name: "", amount: 400 },
    ],
  } as Product;
  const found = (size: number) => toFoundLot({ quantity: "", count: 1, size }, rice);
  expect(found(250)).toEqual({ size: 1000, amount: 250, opened: true });
  expect(found(400)).toEqual({ size: 400, amount: 400 });
  expect(found(1500)).toEqual({ size: 1500, amount: 1500 });
});

test.each([
  // The tomatoes that ended up without an amount.
  [{ quantity: "4", count: 4, size: null }, 400, 1600],
  [{ quantity: "4", count: null, size: null }, 400, 1600],
  [{ quantity: "4 blikken", count: null, size: null }, 400, 1600],
  [{ quantity: "4 blikken van 400gr", count: null, size: null }, 400, 1600],
  [{ quantity: "2 blikken 800 g", count: null, size: null }, 800, 1600],
  [{ quantity: "4 x 400gr", count: null, size: null }, 400, 1600],
  [{ quantity: "400 g", count: null, size: null }, 400, 400],
  // What a recipe asked for is not a size.
  [{ quantity: "330 g", count: null, size: null }, null, 330],
  // No idea, so ask.
  [{ quantity: "", count: null, size: null }, null, null],
  [{ quantity: "een paar", count: null, size: null }, null, null],
])("puts away %o", (bought, size, amount) => {
  const tomatoes = {
    unit: "g",
    counted: true,
    last_size: null,
    units: [{ name: "", amount: 400 }],
  } as unknown as Product;
  expect(readQuantity(bought, tomatoes)).toEqual({ size, amount });
});

test("corrects how much there is", () => {
  const garlic = {
    unit: "stuks",
    teaspoon: null,
    units: [{ name: "bol", amount: 8 }],
  } as unknown as Product;
  expect(
    ["3", "3 tenen", "1 bol", "0", "geen idee"].map((text) => readTotal(text, garlic)),
  ).toEqual([3, 3, 8, 0, null]);
  const lots = [lot({ id: "a", amount: 8 }), lot({ id: "b", amount: 4, opened: true })];
  const change = (id: string, amount: number) => ({ type: "stock_change", id, amount });
  expect(changesToTotal(lots, 6)).toEqual([change("b", -4), change("a", -2)]);
  expect(changesToTotal(lots, 14)).toEqual([change("b", 2)]);
  expect(changesToTotal(lots, 12)).toEqual([]);
});
