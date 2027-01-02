import { expect, test } from "vitest";
import { describeAllergens, formatNutrition, readFacts } from "./facts";
import { byId, type Barcode, type Op } from "./model";
import { applyBarcodeOps } from "./scan";

const read = (product: Record<string, unknown>) => readFacts(product, "2027-01-02");

test("reads what is in a pack", () => {
  const facts = read({
    nutriments: { "energy-kcal_100g": 47.8, fat_100g: 1.5, "saturated-fat_100g": 0.4, salt_100g: 0.1275 },
    nutrition_data_per: "100ml",
    allergens_tags: ["en:milk", "en:none"],
    traces_tags: ["en:milk", "en:sesame-seeds", "nl:iets-anders"],
  })!;
  expect(formatNutrition(facts.nutrition)).toBe(
    "48 kcal, vet 1,5 g, verzadigd 0,4 g, zout 0,13 g (per 100 ml)",
  );
  expect(describeAllergens(facts)).toBe("melk; sporen van sesam, iets anders");
});

test("leaves out what cannot be right", () => {
  const facts = read({ nutriments: { "energy-kcal_100g": 359, fat_100g: 200, proteins_100g: "13", salt_100g: -1 } })!;
  expect(facts.nutrition).toMatchObject({ kcal: 359, fat: null, protein: null, salt: null, per: "g" });
  expect(describeAllergens(facts)).toBe("");
  expect(read({ nutriments: [], allergens_tags: "en:milk" })).toBeNull();
  expect(read({})).toBeNull();
});

test("keeps the facts with the code when the product changes", () => {
  const facts = read({ allergens_tags: ["en:gluten"] });
  const row = { id: "96385074", product_id: "pasta", size: 500, variety: null } as Barcode;
  const ops: Op[] = [
    { op_id: "1", type: "barcode_facts", id: row.id, facts },
    { op_id: "2", type: "barcode", id: row.id, product_id: "rijst", size: null, variety: null },
    { op_id: "3", type: "barcode_facts", id: "unknown", facts },
  ];
  const result = applyBarcodeOps(byId([row]), ops);
  expect([...result.keys()]).toEqual([row.id]);
  expect(result.get(row.id)).toMatchObject({ product_id: "rijst", facts });
});
