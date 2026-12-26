import { expect, test } from "vitest";
import {
  addPurchases,
  type BaseUnit,
  formatAmount,
  parseAmount,
  parseLine,
  parsePurchase,
  parseSize,
  purchase,
} from "./amounts";

test.each([
  ["2", 2],
  ["1,5", 1.5],
  ["1.5", 1.5],
  ["1.000", 1000],
  ["0.125", 0.125],
  ["1/2", 0.5],
  ["1 1/2", 1.5],
  ["1½", 1.5],
  ["¼", 0.25],
  ["0", null],
  ["1/0", null],
  ["veel", null],
  ["", null],
])("reads amount %s", (text, value) => expect(parseAmount(text)).toBe(value));

test.each([
  ["500 g gehakt", 500, "g", "gehakt", ""],
  ["500gr gehakt", 500, "g", "gehakt", ""],
  ["1,5 kilo aardappels", 1.5, "kg", "aardappels", ""],
  ["2 eetlepels olijfolie", 2, "el", "olijfolie", ""],
  ["2 uien, gesnipperd", 2, "stuks", "uien", "gesnipperd"],
  ["1 ½ tl. komijn", 1.5, "tl", "komijn", ""],
  ["2-3 teentjes knoflook, geperst", 3, "teen", "knoflook", "2 tot 3, geperst"],
  ["snufje zout", 1, "snuf", "zout", ""],
  ["peper en zout", null, "", "peper en zout", ""],
  ["- 1 blik tomatenblokjes", 1, "blik", "tomatenblokjes", ""],
  ["1 rode ui", 1, "stuks", "rode ui", ""],
  ["2 netten uien", 2, "netten", "uien", ""],
  ["1 blik", 1, "stuks", "blik", ""],
])("reads line %s", (line, amount, unit, name, note) =>
  expect(parseLine(line, ["netten"])).toEqual({ amount, unit, name, note }),
);

test("a line without a product is nothing", () => {
  expect(parseLine("  ")).toBeNull();
  expect(parseLine("500")).toBeNull();
});

test.each([
  // As entered
  [333, "g", 1, "333 g"],
  [1.2, "l", 1, "1,2 l"],
  [1.5, "stuks", 1, "1½"],
  [2, "blik", 1, "2 blikken"],
  [null, "", 2, ""],
  // Calculated
  [500, "g", 6 / 4, "750 g"],
  [333, "g", 2 / 4, "165 g"],
  [0.5, "kg", 1 / 4, "125 g"],
  [1.5, "kg", 2, "3 kg"],
  [1, "stuks", 1 / 4, "¼"],
  [1, "stuks", 6 / 4, "1½"],
  [2, "el", 1 / 6, "⅓ el"],
  [1, "teen", 5 / 4, "1¼ tenen"],
  [1, "tl", 1 / 100, "⅛ tl"],
  [1.99, "el", 1.001, "2 el"],
  [7, "stuks", 1.5, "11"],
])("shows %s %s times %s as %s", (amount, unit, factor, text) =>
  expect(formatAmount(amount, unit, factor)).toBe(text),
);

test.each<[string, BaseUnit, number | null]>([
  ["350", "g", 350],
  ["1,5 kg", "g", 1500],
  ["1.5l", "ml", 1500],
  ["75 cl", "ml", 750],
  ["10 stuks", "stuks", 10],
  ["2 l", "stuks", null],
  ["groot", "g", null],
])("reads size %s in %s", (text, unit, size) => expect(parseSize(text, unit)).toBe(size));

const PEANUT_BUTTER = { unit: "g" as const, units: [{ name: "", amount: 350 }] };
const GARLIC = { unit: "stuks" as const, units: [{ name: "bol", amount: 8 }] };
const EGGS = { unit: "stuks" as const, units: [{ name: "", amount: 10 }] };

test.each([
  ["", 350, PEANUT_BUTTER, "350 g", 1, 350],
  ["2", 350, PEANUT_BUTTER, "2 × 350 g", 2, 350],
  ["2", null, PEANUT_BUTTER, "2", 2, null],
  ["600 g", 350, PEANUT_BUTTER, "600 g", 1, 600],
  ["600", 350, PEANUT_BUTTER, "600 g", 1, 600],
  ["3 x 1,5 kg", 350, PEANUT_BUTTER, "3 × 1,5 kg", 3, 1500],
  ["een pot", 350, PEANUT_BUTTER, "een pot", null, null],
  ["2 x groot", 350, PEANUT_BUTTER, "2 x groot", null, null],
  ["10 stuks", null, EGGS, "10 stuks", 1, 10],
  ["4 stuks", 10, EGGS, "4", 4, null],
  ["2", 10, EGGS, "2 × 10 stuks", 2, 10],
  ["4 blikken", 350, PEANUT_BUTTER, "4 × 350 g", 4, 350],
  ["4 blikken van 400gr", 350, PEANUT_BUTTER, "4 × 400 g", 4, 400],
  ["4 blikken", null, PEANUT_BUTTER, "4 blikken", null, null],
  [
    "2 bollen",
    8,
    { unit: "stuks" as const, units: [{ name: "", amount: 8 }] },
    "2 × 8 stuks",
    2,
    8,
  ],
  ["2 pakken", null, EGGS, "2 × 10 stuks", 2, 10],
  ["2 bollen", null, GARLIC, "2 bollen", 2, 8],
  ["1 bol", 8, GARLIC, "1 bol", 1, 8],
  ["2", 8, GARLIC, "2 bollen", 2, 8],
  ["2", null, GARLIC, "2 tenen", 2, null],
  ["3 tenen", 8, GARLIC, "3 tenen", 3, null],
  ["2 pakken", 350, undefined, "2 pakken", null, null],
])("reads quantity %s with size %s", (text, chosen, product, quantity, count, size) =>
  expect(parsePurchase(text, chosen, product)).toEqual({ quantity, count, size }),
);

const GRAMS = { unit: "g" as const, units: [] };

test("buys both", () => {
  const pot = purchase(1, 350, GRAMS);
  const none = { quantity: "", count: null, size: null };
  expect(addPurchases(pot, purchase(2, 350, GRAMS), GRAMS)).toEqual(purchase(3, 350, GRAMS));
  expect(addPurchases(pot, purchase(1, 600, GRAMS), GRAMS).quantity).toBe("350 g + 600 g");
  expect(addPurchases(pot, none, GRAMS)).toEqual(pot);
  expect(addPurchases(none, pot, GRAMS)).toEqual(pot);
});
