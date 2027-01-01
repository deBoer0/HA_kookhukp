import { expect, test } from "vitest";
import expected from "../../tests/shared_recipes.json";
import type { CookbookRows } from "./model";
import { fileName, fromFile, toFile } from "./share";

/** The same rows with what stays at home. */
const cookbook = {
  recipes: [
    ...expected.recipes.map((row) => ({ ...row, added_by: "u1", changed_by: "u1", removed: false, rev: 7 })),
    { id: "other", name: "Iets anders", servings: 1, ingredients: [{ product_id: "zout" }] },
  ],
  products: [
    ...expected.products.map((row) => ({ ...row, shop_id: "slager", reorder: "opened", minimum: 3, last_place: "pantry", rev: 7 })),
    { id: "zout", name: "Zout", substitutes: [] },
  ],
} as unknown as CookbookRows;

test("a recipe goes with everything it needs, and nothing else", () => {
  const text = toFile([cookbook.recipes[0]!], cookbook);
  expect(JSON.parse(text)).toEqual(expected);
  expect(fromFile(text)).toEqual({ recipes: expected.recipes, products: expected.products });
});

test("a variant without its main recipe stands on its own", () => {
  const variant = { ...cookbook.recipes[2]!, id: "v", variant_of: "pesto" };
  const rows = { ...cookbook, recipes: [...cookbook.recipes, variant] };
  expect(JSON.parse(toFile([variant], rows)).recipes[0].variant_of).toBeNull();
  const all = JSON.parse(toFile(rows.recipes.filter(({ id }) => id !== "other"), rows));
  expect(all.recipes.at(-1).variant_of).toBe("pesto");
});

test.each(["", "melk", "null", "[]", '{"kookhulp": "recepten"}'])("refuses %j", (text) => {
  expect(() => fromFile(text)).toThrow("geen bestand met recepten");
});

test("says when the app is too old", () => {
  expect(() => fromFile(JSON.stringify({ ...expected, version: 2 }))).toThrow("nieuwere versie");
});

test("makes a name for the file", () => {
  expect(fileName("Crème brûlée 1/2?")).toBe("Kookhulp - Crème brûlée 12.txt");
});
