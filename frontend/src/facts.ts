/** What is in a pack, as Open Food Facts tells it. */

import { formatExact } from "./amounts";
import type { Nutrient, PackFacts } from "./model";

/** In the order of the label on a pack, with the names there. */
export const NUTRIENTS: [Nutrient, string, sub?: true][] = [
  ["kcal", "Energie"],
  ["fat", "Vet"],
  ["saturated", "waarvan verzadigd", true],
  ["carbs", "Koolhydraten"],
  ["sugars", "waarvan suikers", true],
  ["fiber", "Vezels"],
  ["protein", "Eiwitten"],
  ["salt", "Zout"],
];

const FIELDS: Record<Nutrient, string> = {
  kcal: "energy-kcal_100g",
  fat: "fat_100g",
  saturated: "saturated-fat_100g",
  carbs: "carbohydrates_100g",
  sugars: "sugars_100g",
  fiber: "fiber_100g",
  protein: "proteins_100g",
  salt: "salt_100g",
};

/** The 14 that have to be on a pack in Europe. */
const ALLERGENS: Record<string, string> = {
  "en:gluten": "gluten",
  "en:crustaceans": "schaaldieren",
  "en:eggs": "ei",
  "en:fish": "vis",
  "en:peanuts": "pinda",
  "en:soybeans": "soja",
  "en:milk": "melk",
  "en:nuts": "noten",
  "en:celery": "selderij",
  "en:mustard": "mosterd",
  "en:sesame-seeds": "sesam",
  "en:sulphur-dioxide-and-sulphites": "sulfiet",
  "en:lupin": "lupine",
  "en:molluscs": "weekdieren",
};

const allergenName = (tag: string) =>
  ALLERGENS[tag] ?? tag.replace(/^\w\w:/, "").replaceAll("-", " ");

/** Such as "gluten, ei". Empty if nobody filled it in, which is not the same as none. */
export const formatAllergens = (tags: string[]) => tags.map(allergenName).join(", ");

/** The facts in an answer. Null if it has none, and what cannot be right is left out. */
export function readFacts(product: Record<string, unknown>, day: string): PackFacts | null {
  const nutriments = (product["nutriments"] ?? {}) as Record<string, unknown>;
  const values = Object.fromEntries(
    NUTRIENTS.map(([key]) => {
      const value = nutriments[FIELDS[key]];
      const most = key === "kcal" ? 1000 : 100;
      const right = typeof value === "number" && value >= 0 && value <= most;
      return [key, right ? Number(value.toFixed(key === "kcal" ? 0 : 2)) : null];
    }),
  ) as Record<Nutrient, number | null>;
  const tags = (key: string) => {
    const found = product[key];
    return (Array.isArray(found) ? found : [])
      .filter((tag): tag is string => typeof tag === "string" && tag.trim().length > 0)
      // "None" can also mean that someone did not know.
      .filter((tag) => tag !== "en:none" && tag.length <= 200)
      .slice(0, 50);
  };
  const allergens = tags("allergens_tags");
  const facts = {
    day,
    nutrition: Object.values(values).some((value) => value !== null)
      ? { per: product["nutrition_data_per"] === "100ml" ? ("ml" as const) : ("g" as const), ...values }
      : null,
    allergens,
    traces: tags("traces_tags").filter((tag) => !allergens.includes(tag)),
  };
  return facts.nutrition || facts.allergens.length + facts.traces.length > 0 ? facts : null;
}

export const formatNutrient = (key: Nutrient, value: number) =>
  key === "kcal" ? `${value} kcal` : `${formatExact(value)} g`;

/** The values on one line, to compare them. */
export function formatNutrition(nutrition: PackFacts["nutrition"]): string {
  if (!nutrition) {
    return "";
  }
  const values = NUTRIENTS.flatMap(([key, label]) => {
    const value = nutrition[key];
    return value === null
      ? []
      : [key === "kcal" ? `${value} kcal` : `${label.replace("waarvan ", "").toLowerCase()} ${formatNutrient(key, value)}`];
  });
  return `${values.join(", ")} (per 100 ${nutrition.per})`;
}

/** What is in it and what may be, such as "gluten; sporen van ei". */
export const describeAllergens = ({ allergens, traces }: Pick<PackFacts, "allergens" | "traces">) =>
  [formatAllergens(allergens), traces.length > 0 && `sporen van ${formatAllergens(traces)}`]
    .filter(Boolean)
    .join("; ");
