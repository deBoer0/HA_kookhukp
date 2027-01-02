import type { BaseUnit, Purchase } from "./amounts";
import type { Shared } from "./share";

export interface Item {
  id: string;
  name: string;
  quantity: string;
  /** Null for something that is not in the list of products. */
  product_id: string | null;
  count: number | null;
  size: number | null;
  /**
   * Only for what is not in the list of products. Missing in what a phone kept from
   * before version 0.16.0.
   */
  shop_id?: string | null;
  shop_position?: number | null;
  added_by: string | null;
  added_at: number;
  checked: boolean;
  checked_by: string | null;
  removed: boolean;
  /** Goes up with every change on the server. 0 means: only on this phone. */
  rev: number;
}

export interface Product {
  id: string;
  name: string;
  unit: BaseUnit;
  /** The sizes in which it is sold: 350 g, or with a name: 1 blik = 400 g. */
  units: { name: string; amount: number }[];
  /** The size that was chosen last. */
  last_size: number | null;
  aliases: string[];
  /** Ids of products that may take its place in a recipe. */
  substitutes: string[];
  /** The weight in grams, only for a product in grams. */
  teaspoon: number | null;
  /** Such as water: it is not bought, and a recipe never lacks it. */
  always_there: boolean;
  /** Whether we keep track of how much there is, or only of whether there is any. */
  counted: boolean;
  /** When it goes to the shopping list by itself. */
  reorder: "never" | "one" | "opened" | "minimum" | "empty";
  minimum: number | null;
  /** In the refrigerator. 0 is for what can be cooked frozen. */
  thaw_hours: number | null;
  /** How long it stays good once it is open. 0 is for when that does not matter. */
  opened_days: number | null;
  /** Where it was put away the last time. */
  last_place: Place | null;
  /** Where it is bought. The shop may have been removed. */
  shop_id: string | null;
  /** The order in that shop, compared to the others. Null: not known yet, so last. */
  shop_position: number | null;
  removed: boolean;
  rev: number;
  /** Only for what leftoverProduct makes: this is counted in servings. */
  leftover?: boolean;
}

/** Leftovers as if they were a product, to divide them over the meals. */
export const leftoverProduct = (name: string): Product => ({
  id: `leftover:${name}`,
  name,
  leftover: true,
  unit: "stuks",
  units: [],
  last_size: null,
  aliases: [],
  substitutes: [],
  teaspoon: null,
  always_there: false,
  counted: true,
  reorder: "never",
  minimum: null,
  thaw_hours: 24,
  opened_days: null,
  last_place: null,
  shop_id: null,
  shop_position: null,
  removed: false,
  rev: 0,
});

export const productOf = (lot: Lot, products: ReadonlyMap<string, Product>) =>
  products.get(lot.product_id ?? "") ?? leftoverProduct(lot.name ?? "");

export type Place = "pantry" | "fridge" | "freezer";

/**
 * What was put away together: a number of packs of one size, or a loose amount.
 * How many packs are closed follows from what is left: 900 g in packs of 500 g is
 * one closed pack and one open one.
 */
export interface Lot {
  id: string;
  /** Null for leftovers and what is ready to eat: that has a name, and servings. */
  product_id: string | null;
  /** Missing, like opened_on, in what a phone kept from before version 0.13.0. */
  name?: string | null;
  size: number | null;
  /** In the unit of the product. Null: there is some, but we do not know how much. */
  amount: number | null;
  /** Whether one of the packs is open. */
  opened: boolean;
  /** Since when, if that is known. */
  opened_on?: string | null;
  /** Such as penne, for pasta. Missing before version 0.21.0. */
  variety?: string | null;
  place: Place;
  best_before: string | null;
  thawed_on: string | null;
  added_at: number;
  removed: boolean;
  rev: number;
}

export interface Shop {
  id: string;
  name: string;
  position: number;
  removed: boolean;
  rev: number;
}

export type Nutrient =
  | "kcal"
  | "fat"
  | "saturated"
  | "carbs"
  | "sugars"
  | "fiber"
  | "protein"
  | "salt";

/** What is in a pack. Anyone can fill that in at Open Food Facts. */
export interface PackFacts {
  /** When it was looked up. */
  day: string;
  /** For 100 g or ml: the energy in kcal and the rest in grams. */
  nutrition: ({ per: "g" | "ml" } & Record<Nutrient, number | null>) | null;
  /** Tags such as en:gluten. Empty: nobody filled it in. */
  allergens: string[];
  traces: string[];
}

/** Which product is behind a barcode. */
export interface Barcode {
  /** The code itself: 8 or 13 digits. */
  id: string;
  /** Null for one that was taken away from a product. */
  product_id: string | null;
  /** What is in one pack. Null: a single piece, or we do not know. */
  size: number | null;
  /** For a product that stands for several, such as penne for pasta. */
  variety: string | null;
  facts: PackFacts | null;
  removed: boolean;
  rev: number;
}

/** What is set in Home Assistant, or in the app on one phone. There is one of these. */
export interface Settings {
  id: string;
  /** Dessert has none: it comes with dinner. */
  meal_times: Record<Exclude<Slot, "dessert">, string>;
  remind_at: string;
  /** Missing before version 0.18.0. */
  remind_again_at?: string;
  /** For how many people a meal is planned. Missing before version 0.15.0. */
  servings?: number | null;
  removed: boolean;
  rev: number;
}

export type LocalTime = keyof Settings["meal_times"] | "remind_at" | "remind_again_at";

/** Either a product, or another recipe of which the amount is in servings. */
export interface Ingredient {
  product_id: string | null;
  /** The other recipe. Missing in what a phone kept from before version 0.5.0. */
  part_id?: string | null;
  amount: number | null;
  unit: string;
  note: string;
  optional: boolean;
}

export interface Recipe {
  id: string;
  name: string;
  /** The main recipe. Missing in what a phone kept from before version 0.7.0. */
  variant_of?: string | null;
  /** What it is for. Missing in what a phone kept from before version 0.11.0. */
  kinds?: Kind[];
  /** Ids of sauces to choose from when it is planned. Missing before version 0.14.0. */
  sauces?: string[];
  servings: number;
  minutes: number | null;
  method: string;
  source: string;
  ingredients: Ingredient[];
  added_by: string | null;
  changed_by: string | null;
  removed: boolean;
  rev: number;
}

export type Slot = "breakfast" | "lunch" | "dinner" | "dessert";

/** What a recipe is for: a meal, or a sauce to go with one. */
export type Kind = Slot | "sauce";

export interface Meal {
  id: string;
  /** Such as 2026-12-24. */
  date: string;
  slot: Slot;
  /** Without a recipe there is only a name, such as "Uit eten". */
  recipe_id: string | null;
  name: string;
  servings: number;
  /**
   * For the whole meal, if it has no recipe. Missing in what a phone kept from before
   * version 0.9.0.
   */
  ingredients?: Ingredient[];
  /**
   * Ids of recipes that go with it, for as many people. Missing in what a phone kept
   * from before version 0.14.0.
   */
  sauces?: string[];
  /**
   * Whether its name is that of leftovers, or of something ready to eat, in the stock.
   * Missing in what a phone kept from before version 0.15.0.
   */
  leftover?: boolean;
  /** Whether its products went to the shopping list. */
  listed: boolean;
  cooked: boolean;
  removed: boolean;
  rev: number;
}

/** A product that is bought every week. */
export interface Weekly extends Purchase {
  id: string;
  product_id: string;
  /** The day on which it went to the shopping list. */
  listed_on: string | null;
  removed: boolean;
  rev: number;
}

export interface CookbookRows {
  products: Product[];
  recipes: Recipe[];
  meals: Meal[];
  weekly: Weekly[];
  stock: Lot[];
  shops: Shop[];
  settings: Settings[];
  barcodes: Barcode[];
}

export type NewProduct = Pick<Product, "id" | "name" | "unit">;

type StockFields =
  | "teaspoon"
  | "always_there"
  | "counted"
  | "reorder"
  | "minimum"
  | "thaw_hours"
  | "opened_days"
  | "shop_id";

/** What the server does not get about its stock stays as it is. */
export type ProductFields = Pick<Product, "name" | "unit" | "units" | "aliases" | "substitutes"> &
  Partial<Pick<Product, StockFields>>;

/** Unlike changes of the shopping list, these need a connection. */
export type CookbookRequest =
  | {
      type: "kookhulp/recipe/save";
      key: string;
      base_rev: number;
      recipe: Omit<Recipe, "id" | "added_by" | "changed_by" | "removed" | "rev">;
      new_products: NewProduct[];
    }
  | ({ type: "kookhulp/recipe/import" } & Shared)
  | {
      type: "kookhulp/product/save";
      key: string;
      base_rev: number;
      product: ProductFields;
      new_products: NewProduct[];
    }
  | {
      type: "kookhulp/meal/save";
      key: string;
      base_rev: number;
      meal: Omit<Meal, "id" | "ingredients" | "listed" | "cooked" | "removed" | "rev"> & {
        ingredients: Omit<Ingredient, "part_id">[];
      };
      new_products: NewProduct[];
    }
  | {
      type: "kookhulp/weekly/save";
      key: string;
      base_rev: number;
      weekly: Omit<Weekly, "id" | "listed_on" | "removed" | "rev">;
    }
  | { type: "kookhulp/shop/save"; key: string; base_rev: number; shop: Pick<Shop, "name"> }
  | { type: "kookhulp/settings/save"; servings: number }
  /** Only in the app on one phone. Home Assistant has its own page for this. */
  | ({ type: "kookhulp/settings/save" } & Record<LocalTime, string>)
  | { type: "kookhulp/planning/set_listed"; date: string; meals: string[]; weekly: string[] }
  | {
      type: `kookhulp/${"recipe" | "product" | "meal" | "weekly" | "shop"}/set_removed`;
      key: string;
      removed: boolean;
    };

type ItemPurchase = Pick<Item, "quantity"> & Partial<Pick<Item, "product_id" | "count" | "size">>;

export type Change =
  | ({ type: "add"; id: string; name: string } & ItemPurchase)
  /** A change of the name also needs the product, and one of the quantity all of it. */
  | ({ type: "edit"; id: string; name?: string } & Partial<ItemPurchase>)
  | { type: "check"; id: string; checked: boolean }
  | ShopChange
  | ({ type: "barcode" } & Pick<Barcode, "id" | "product_id" | "size" | "variety">)
  | ({ type: "barcode_facts" } & Pick<Barcode, "id" | "facts">)
  | { type: "remove"; ids: string[] }
  | { type: "restore"; ids: string[] }
  | StockChange;

/** For the product if there is one, so it is right the next time too. */
export interface ShopChange {
  type: "shop";
  id: string;
  product_id?: string;
  shop_id: string | null;
  /** Missing: where it was, or last if it was in another shop. */
  position?: number | null;
  /** What gets another place in the same shop because of this. */
  others?: { id?: string; product_id?: string; position: number }[];
}

export interface Take {
  /** Of the lot. */
  id: string;
  /** Null: all of it. */
  amount: number | null;
}

export type StockChange =
  | ({
      type: "stock_add";
      id: string;
      opened?: boolean;
      best_before?: string | null;
      variety?: string | null;
      /** The item of the shopping list that is put away. */
      item_id?: string;
    } & Pick<Lot, "product_id" | "name" | "size" | "amount" | "place">)
  /** The amount is what is added or, below zero, what is taken. */
  | { type: "stock_change"; id: string; amount: number; opened?: boolean }
  | {
      type: "stock_edit";
      id: string;
      place?: Place;
      best_before?: string | null;
      opened_on?: string | null;
      variety?: string | null;
    }
  /** Without an amount the lot itself moves, otherwise a part of it gets new_id. */
  | {
      type: "stock_move";
      id: string;
      new_id: string;
      amount: number | null;
      place: Place;
      best_before: string | null;
    }
  | { type: "stock_remove" | "stock_restore"; ids: string[] }
  /** The id is that of the meal. */
  | { type: "cook"; id: string; cooked: boolean; takes: Take[] };

/** A change with a unique number, so that sending it twice does no harm. */
export type Op = Change & { op_id: string };

export type Items = ReadonlyMap<string, Item>;

/** crypto.randomUUID does not exist on http://, where the panel also runs. */
export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Take over changes from the server, unless we already know something newer. */
export function mergeRows<T extends { id: string; rev: number }>(
  rows: ReadonlyMap<string, T>,
  changed: T[],
): ReadonlyMap<string, T> {
  const merged = new Map(rows);
  for (const row of changed) {
    const known = merged.get(row.id);
    if (!known || known.rev <= row.rev) {
      merged.set(row.id, row);
    }
  }
  return merged;
}

export const byId = <T extends { id: string }>(rows: T[]): ReadonlyMap<string, T> =>
  new Map(rows.map((row) => [row.id, row]));

/** The shop and the place in it after a change. */
export const inShop = (
  { shop_id, position }: ShopChange,
  shopBefore: string | null | undefined,
  positionBefore: number | null | undefined,
) => ({
  shop_id,
  shop_position:
    position !== undefined ? position : shop_id === shopBefore ? (positionBefore ?? null) : null,
});

/** Show changes that the server has not confirmed yet. */
export function applyOps(items: Items, ops: Op[]): Items {
  const result = new Map(items);
  const update = (id: string, values: Partial<Item>) => {
    const item = result.get(id);
    if (item) {
      result.set(id, { ...item, ...values });
    }
  };
  for (const op of ops) {
    switch (op.type) {
      case "add":
        if (!result.has(op.id)) {
          result.set(op.id, {
            id: op.id,
            name: op.name,
            quantity: op.quantity,
            product_id: op.product_id ?? null,
            count: op.count ?? null,
            size: op.size ?? null,
            added_by: null,
            added_at: Date.now() / 1000,
            checked: false,
            checked_by: null,
            removed: false,
            rev: 0,
          });
        }
        break;
      case "edit":
        update(op.id, {
          ...(op.name !== undefined && { name: op.name }),
          ...(op.quantity !== undefined && {
            quantity: op.quantity,
            count: op.count ?? null,
            size: op.size ?? null,
          }),
          ...((op.name !== undefined || op.product_id) && { product_id: op.product_id ?? null }),
        });
        break;
      case "check":
        update(op.id, { checked: op.checked, checked_by: null });
        break;
      case "shop":
        if (!op.product_id) {
          const item = result.get(op.id);
          update(op.id, inShop(op, item?.shop_id, item?.shop_position));
        }
        for (const other of op.others ?? []) {
          if (other.id && !other.product_id && result.get(other.id)?.shop_id === op.shop_id) {
            update(other.id, { shop_position: other.position });
          }
        }
        break;
      case "remove":
        op.ids.forEach((id) => update(id, { removed: true }));
        break;
      case "restore":
        op.ids.forEach((id) => update(id, { removed: false }));
        break;
      case "stock_add":
        if (op.item_id) {
          update(op.item_id, { removed: true });
        }
        break;
    }
  }
  return result;
}

export const SLOTS: Slot[] = ["breakfast", "lunch", "dinner", "dessert"];

export const SLOT_NAMES: Record<Slot, string> = {
  breakfast: "Ontbijt",
  lunch: "Lunch",
  dinner: "Avondeten",
  dessert: "Dessert",
};

export const KINDS: Kind[] = [...SLOTS, "sauce"];

export const KIND_NAMES: Record<Kind, string> = { ...SLOT_NAMES, sauce: "Saus" };

/** Until version 0.11.0 all recipes were for dinner. */
export const kindsOf = (recipe: Recipe): Kind[] => recipe.kinds ?? ["dinner"];

/** After a tap on one of the kinds. A sauce is not a meal, so it does not go with the others. */
export function toggleKind(kinds: Kind[], kind: Kind): Kind[] {
  if (kinds.includes(kind)) {
    return kinds.filter((other) => other !== kind);
  }
  // In the order of the day, like the server does.
  return KINDS.filter(
    (other) => other === kind || (kinds.includes(other) && kind !== "sauce" && other !== "sauce"),
  );
}

export const byMoment = (a: Meal, b: Meal) =>
  a.date.localeCompare(b.date) ||
  SLOTS.indexOf(a.slot) - SLOTS.indexOf(b.slot) ||
  (a.id < b.id ? -1 : 1);

export const sameName = (a: string, b: string) =>
  a.trim().toLocaleLowerCase("nl") === b.trim().toLocaleLowerCase("nl");

export const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, "nl", { sensitivity: "base" });

/** Find a product by its name or one of its other names. */
export const findProduct = (products: Product[], name: string) =>
  products.find((product) => sameName(product.name, name)) ??
  products.find((product) => product.aliases.some((alias) => sameName(alias, name)));
