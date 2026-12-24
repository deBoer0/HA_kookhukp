import { expect, test } from "vitest";
import { formatAmount, parseAmount, parseLine } from "./amounts";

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
