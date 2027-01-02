import { expect, test } from "vitest";
import { applyStockOps } from "./lots";
import { byId, type Lot, type Product, type StockChange } from "./model";
import {
  applyBarcodeOps,
  isOwnOfShop,
  matchProducts,
  readCode,
  readContent,
  readFood,
  readVariety,
  stillToBuy,
  takeEmpty,
} from "./scan";

const product = (name: string, values: Partial<Product> = {}) =>
  ({ id: name, name, unit: "g", units: [], aliases: [], teaspoon: null, ...values }) as Product;
const penne = product("penne");

const lot = (id: string, values: Partial<Lot> = {}): Lot => ({
  ...{ id, product_id: "penne", size: 500, amount: 1000, opened: false, opened_on: null },
  ...{ place: "pantry", best_before: null, thawed_on: null, added_at: 0, removed: false, rev: 1 },
  ...values,
});

const apply = (lots: Lot[], changes: StockChange[]) =>
  applyStockOps(byId(lots), new Map(), changes.map((row, i) => ({ ...row, op_id: `${i}` }))).stock;

test("reads the digits under a barcode", () => {
  expect(readCode("8 076800 195057")).toBe("8076800195057");
  expect(readCode("8076800195058")).toBeNull();
  expect(readCode("807680019505")).toBeNull();
  // An American code, and a short one.
  expect(readCode("036000291452")).toBe("0036000291452");
  expect(readCode("96385074")).toBe("96385074");
  expect(isOwnOfShop("2112345678900")).toBe(true);
  // Lidl has short ones that stay the same.
  expect(isOwnOfShop("20005733")).toBe(false);
});

test("reads what is in a pack", () => {
  const pieces = product("ei", { unit: "stuks" });
  const drink = product("cola", { unit: "ml" });
  expect(readContent("500 g", penne)).toBe(500);
  expect(readContent("1,5 l", drink)).toBe(1500);
  expect(readContent("6 x 330 ml", drink)).toBe(1980);
  expect(readContent("6 x 330 ml", pieces)).toBe(6);
  expect(readContent("10 stuks", pieces)).toBe(10);
  expect(readContent("1 stuks", pieces)).toBeNull();
  expect(readContent("400 g", pieces)).toBeNull();
  expect(readContent("een pak", penne)).toBeNull();
});

test("reads Open Food Facts, whatever is in it", () => {
  const answer = { product_name: "Penne  Rigate", quantity: "500 g ℮", brands: "Barilla, Other" };
  expect(readFood(JSON.stringify({ product: answer }))).toEqual({
    ...{ name: "Penne Rigate", brand: "Barilla", content: "500 g", kinds: [], facts: null },
  });
  expect(readFood('{"product": {"product_name": 3}}')).toBeNull();
  expect(readFood('{"status": 0}')).toBeNull();
  expect(readFood("null")).toBeNull();
  expect(readFood("<html>")).toBeNull();
});

test("finds our product in the name on the pack", () => {
  const all = [penne, product("ui"), product("volkoren penne"), product("tomaat", { aliases: ["tomaten"] })];
  const names = (text: string) => matchProducts(all, { name: text, kinds: [] }).map(({ name }) => name);
  expect(names("Volkoren Penne Rigate")).toEqual(["volkoren penne", "penne"]);
  expect(names("Gezeefde tomaten")).toEqual(["tomaat"]);
  // Only whole words.
  expect(names("Fruit")).toEqual([]);
});

test("finds the product that stands for several, by the kind of food", () => {
  const food = readFood(
    JSON.stringify({
      product: {
        product_name: "Spaghetti Nº5",
        categories_tags_nl: ["Granen", "en:Pastas and dumplings", "Pasta", "Spaghettis"],
      },
    }),
  )!;
  const all = [product("granen"), product("pasta"), product("pastasaus")];
  expect(matchProducts(all, food).map(({ name }) => name)).toEqual(["pasta", "granen"]);
  const own = [...all, product("spaghetti")];
  expect(matchProducts(own, food)[0]!.name).toBe("spaghetti");
  expect(readVariety("Pasta ", product("pasta"))).toBeNull();
  expect(readVariety(food.name, product("pasta"))).toBe("Spaghetti Nº5");
});

test("an empty pack is of the variety that was scanned", () => {
  const lots = [
    lot("spaghetti", { variety: "Spaghetti", amount: 300, opened: true }),
    lot("onbekend"),
    lot("penne", { variety: "Penne" }),
  ];
  const from = (rows: Lot[], variety: string | null) =>
    takeEmpty(rows, penne, 500, variety)!.change;
  expect(from(lots, "penne")).toMatchObject({ id: "penne" });
  // What nobody gave a variety can be anything, which is more likely than another one.
  expect(from(lots.slice(0, 2), "Penne")).toMatchObject({ id: "onbekend" });
  expect(from(lots, null)).toMatchObject({ id: "onbekend" });
});

test("an empty pack is the one that was open", () => {
  const lots = [lot("dicht"), lot("open", { amount: 700, opened: true, opened_on: "2026-12-30" })];
  const taken = takeEmpty(lots, penne, 500)!;
  const after = apply(lots, [taken.change]);
  expect(after.get("open")).toMatchObject({ amount: 500, opened: false });
  expect(after.get("dicht")!.amount).toBe(1000);
  expect(apply(lots, [taken.change, ...taken.undo])).toEqual(byId(lots));
});

test("without an open pack, what has to be used first goes first", () => {
  const lots = [
    lot("later", { best_before: "2027-05-01" }),
    lot("eerst", { best_before: "2027-02-01" }),
    lot("vriezer", { place: "freezer", best_before: "2027-01-01" }),
    lot("groot", { size: 1000, best_before: "2027-01-01" }),
  ];
  const taken = takeEmpty(lots, penne, 500)!;
  expect(taken.change).toEqual({ type: "stock_change", id: "eerst", amount: -500, opened: false });
  expect(apply(lots, [taken.change, ...taken.undo])).toEqual(byId(lots));
});

test("an empty pack of something loose or not counted", () => {
  const change = (values: Partial<Lot>, of = penne) => takeEmpty([lot("a", values)], of, null)?.change;
  expect(change({ size: null, amount: null })).toEqual({ type: "stock_remove", ids: ["a"] });
  expect(change({ size: null, amount: 330 })).toMatchObject({ amount: -330 });
  const pieces = product("penne", { unit: "stuks" });
  expect(change({ size: null, amount: 3 }, pieces)).toMatchObject({ amount: -1 });
  expect(takeEmpty([lot("a", { product_id: "rijst" })], penne, 500)).toBeNull();
});

test("what was bought goes off the list", () => {
  const left = (count: number | null, size: number | null, bought: number | null, of = penne) =>
    stillToBuy({ count, size }, bought, of)?.quantity ?? null;
  expect(left(1, 500, 500)).toBeNull();
  expect(left(3, 500, 500)).toBe("2 × 500 g");
  expect(left(2, 500, 1000)).toBeNull();
  expect(left(2, 500, null)).toBe("500 g");
  expect(left(2, null, 500)).not.toBeNull();
  // Only a text, such as 330 g for a recipe.
  expect(left(null, null, 500)).toBeNull();
  expect(left(10, null, 10, product("ei", { unit: "stuks" }))).toBeNull();
});

test("shows a barcode before the server has it", () => {
  const known = byId([{ id: "96385074", product_id: "penne", size: 500, variety: "Penne", facts: null, removed: false, rev: 4 }]);
  const op = { op_id: "1", type: "barcode" as const, id: "96385074" };
  const after = applyBarcodeOps(known, [{ ...op, product_id: "rijst", size: null, variety: null }]);
  expect(after.get("96385074")).toMatchObject({ product_id: "rijst", size: null, rev: 4 });
  const gone = applyBarcodeOps(known, [{ ...op, product_id: null, size: null, variety: null }]);
  expect(gone.get("96385074")!.removed).toBe(true);
});
