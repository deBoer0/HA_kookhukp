import { byId, type CookbookRows, type Product, type ProductFields, type Recipe } from "./model";
import type { Phone } from "./shell";

type SharedRecipe = Pick<
  Recipe,
  "id" | "name" | "servings" | "minutes" | "method" | "source" | "ingredients"
> &
  Partial<Pick<Recipe, "variant_of" | "kinds" | "sauces">>;
type SharedProduct = { id: string } & ProductFields;

/** What is in a file with recipes. The ids only say what belongs together. */
export interface Shared {
  recipes: SharedRecipe[];
  products: SharedProduct[];
}

/** So that we can tell another file from one that a newer app made. */
const VERSION = 1;

/** Nothing about our house: not where we buy it, or when we want more of it. */
const shareProduct = (product: Product, ids: ReadonlySet<string>): SharedProduct => ({
  id: product.id,
  name: product.name,
  unit: product.unit,
  units: product.units,
  aliases: product.aliases,
  substitutes: product.substitutes.filter((other) => ids.has(other)),
  teaspoon: product.teaspoon,
  always_there: product.always_there,
  counted: product.counted,
  thaw_hours: product.thaw_hours,
  opened_days: product.opened_days,
});

/** Make a file with these recipes, and with what they need. */
export function toFile(chosen: Recipe[], cookbook: CookbookRows): string {
  const recipes = byId(cookbook.recipes);
  const found = new Map<string, Recipe>();
  const add = (recipe?: Recipe) => {
    if (recipe && !found.has(recipe.id)) {
      found.set(recipe.id, recipe);
      recipe.ingredients.forEach((line) => add(recipes.get(line.part_id ?? "")));
      recipe.sauces?.forEach((id) => add(recipes.get(id)));
    }
  };
  chosen.forEach(add);

  const products = byId(cookbook.products);
  const needed = [...found.values()].flatMap((recipe) =>
    recipe.ingredients.flatMap((line) => products.get(line.product_id ?? "") ?? []),
  );
  const ids = new Set(
    needed.flatMap(({ id, substitutes }) => [id, ...substitutes.filter((other) => products.has(other))]),
  );
  return JSON.stringify({
    kookhulp: "recepten",
    version: VERSION,
    recipes: [...found.values()].map((recipe) => ({
      id: recipe.id,
      name: recipe.name,
      variant_of: found.has(recipe.variant_of ?? "") ? recipe.variant_of : null,
      kinds: recipe.kinds,
      sauces: recipe.sauces,
      servings: recipe.servings,
      minutes: recipe.minutes,
      method: recipe.method,
      source: recipe.source,
      // A product that is gone here would make the whole file useless there.
      ingredients: recipe.ingredients
        .filter((line) => recipes.has(line.part_id ?? "") || products.has(line.product_id ?? ""))
        .map(({ product_id, part_id = null, amount, unit, note, optional }) => ({
          product_id,
          part_id,
          amount,
          unit,
          note,
          optional,
        })),
    })),
    products: [...ids].map((id) => shareProduct(products.get(id)!, ids)),
  });
}

/** Read such a file, or throw what to tell the user. */
export function fromFile(text: string): Shared {
  let data: Partial<Shared & { kookhulp: string; version: number }> | null = null;
  try {
    data = JSON.parse(text);
  } catch {
    // Any other file.
  }
  if (data?.kookhulp !== "recepten" || !data.recipes?.length || !data.products) {
    throw new Error("Dit is geen bestand met recepten uit Kookhulp.");
  }
  if (data.version !== VERSION) {
    throw new Error("Dit bestand komt uit een nieuwere versie van Kookhulp. Werk de app eerst bij.");
  }
  return { recipes: data.recipes, products: data.products };
}

/** A name that every phone accepts. Browsers only share certain kinds of files. */
export const fileName = (title: string) =>
  `Kookhulp - ${title.replace(/[^\p{L}\p{N} ()-]/gu, "").trim().slice(0, 60)}.txt`;

/** Let the user send a file to someone. Returns what to say if that was not possible. */
export async function shareFile(name: string, text: string, phone?: Phone): Promise<string> {
  if (phone) {
    phone.shareFile(name, text);
    return "";
  }
  const file = new File([text], name, { type: "text/plain" });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return "";
    } catch (err) {
      if ((err as Error).name === "AbortError") {
        return "";
      }
      // Not allowed here after all, so save it.
    }
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  return "Het bestand staat bij je downloads. Van daaruit kun je het versturen.";
}
