/** What a barcode means for the stock and the shopping list. */

import { formatSize, parseSize, purchase, type Purchase } from "./amounts";
import { today } from "./dates";
import { readFacts } from "./facts";
import { packs, useBy } from "./lots";
import { type Barcode, type Item, type Lot, type Op, type PackFacts, type Product, sameName, type StockChange } from "./model";
import type { Phone } from "./shell";
import type { Sync } from "./sync";
import { decodePage } from "./webpage";

/** Show changes that the server has not confirmed yet. */
export function applyBarcodeOps(
  barcodes: ReadonlyMap<string, Barcode>,
  ops: Op[],
): ReadonlyMap<string, Barcode> {
  const result = new Map(barcodes);
  for (const op of ops) {
    if (op.type === "barcode") {
      const { id, product_id, size, variety } = op;
      const { rev = 0, facts = null } = result.get(id) ?? {};
      result.set(id, { id, product_id, size, variety, facts, removed: product_id === null, rev });
    } else if (op.type === "barcode_facts") {
      const known = result.get(op.id);
      if (known) {
        result.set(op.id, { ...known, facts: op.facts });
      }
    }
  }
  return result;
}

/** The way we store a code, or null if a digit must be wrong. */
export function readCode(text: string): string | null {
  const digits = text.replace(/[\s-]/g, "");
  if (!/^(?:\d{8}|\d{12}|\d{13})$/.test(digits)) {
    return null;
  }
  // An American code is a European one that starts with a 0.
  const code = digits.length === 12 ? `0${digits}` : digits;
  const sum = [...code]
    .reverse()
    .reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0);
  return sum % 10 === 0 ? code : null;
}

/**
 * Whether the shop made this code itself, with the price or the weight in it, such as
 * for cheese and meat. The next pack has another code then.
 */
export const isOwnOfShop = (code: string) => code.length === 13 && code.startsWith("2");

/**
 * Read what is in one pack, such as 500 g or 6 x 330 ml. Null if this does not say how
 * much that is in the unit of the product.
 */
export function readContent(text: string, product: Pick<Product, "unit" | "teaspoon">) {
  const [, times, rest = text] = /^\s*(\d{1,3})\s*[x×*]\s*(.+)$/i.exec(text) ?? [];
  const size = parseSize(rest, product.unit, product.teaspoon);
  if (times === undefined) {
    // One piece is not a pack.
    return product.unit === "stuks" && size === 1 ? null : size;
  }
  const count = Number(times);
  if (size !== null) {
    return count * size || null;
  }
  // 6 x 330 ml of what we count are 6 of them.
  return product.unit === "stuks" && count > 1 ? count : null;
}

export interface Food {
  name: string;
  brand: string;
  /** As it is on the pack, such as 500 g. */
  content: string;
  /** What kind of food it is, such as Pasta. */
  kinds: string[];
  facts: PackFacts | null;
}

export const foodUrl = (code: string) =>
  `https://world.openfoodfacts.org/api/v2/product/${code}?lc=nl&fields=product_name,product_name_nl,quantity,brands,categories_tags_nl,nutriments,nutrition_data_per,allergens_tags,traces_tags`;

/** Read the answer of Open Food Facts, which anyone can have filled in. */
export function readFood(text: string): Food | null {
  let product: unknown;
  try {
    product = (JSON.parse(text) as { product?: unknown } | null)?.product;
  } catch {
    return null;
  }
  if (!product || typeof product !== "object") {
    return null;
  }
  const field = (key: string) => {
    const value = (product as Record<string, unknown>)[key];
    return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 200) : "";
  };
  const name = field("product_name_nl") || field("product_name");
  const content = field("quantity").replace(/\s*(?:℮|\be)$/u, "");
  const tags = (product as Record<string, unknown>)["categories_tags_nl"];
  // Those without a Dutch name look like en:Cooking Sauces.
  const kinds = (Array.isArray(tags) ? tags : []).filter(
    (tag): tag is string => typeof tag === "string" && !/^\w\w:/.test(tag),
  );
  const facts = readFacts(product as Record<string, unknown>, today());
  const brand = field("brands").split(",")[0]!.trim();
  return name ? { name, brand, content, kinds, facts } : null;
}

/** Ask Open Food Facts about a code. Only the digits go there. */
export async function lookUp(
  sync: Pick<Sync, "readPage">,
  phone: Phone | undefined,
  code: string,
): Promise<Food | null> {
  try {
    const { body, content_type } = await sync.readPage(foodUrl(code), phone);
    return readFood(decodePage(body, content_type));
  } catch (err) {
    if ((err as { code?: string }).code === "page_missing") {
      return null;
    }
    throw err;
  }
}

const wordsOf = (text: string) =>
  ` ${text.toLocaleLowerCase("nl").replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;

/**
 * Our products for what is in a pack, the best ones first: a name that is on the pack, or
 * else the kind of food, such as pasta for spaghetti.
 */
export function matchProducts(
  products: Product[],
  { name, kinds }: Pick<Food, "name" | "kinds">,
): Product[] {
  const named = matchName(products, name);
  const kindOf = (product: Product) =>
    Math.max(
      ...[product.name, ...product.aliases].map((known) =>
        kinds.reduce((last, kind, index) => (sameName(kind, known) ? index : last), -1),
      ),
    );
  // The kinds go from wide to narrow.
  const ofKind = products
    .filter((product) => !named.includes(product) && kindOf(product) >= 0)
    .sort((a, b) => kindOf(b) - kindOf(a));
  return [...named, ...ofKind].slice(0, 4);
}

function matchName(products: Product[], name: string): Product[] {
  const words = wordsOf(name);
  return products
    .map((product) => ({
      product,
      length: Math.max(
        ...[product.name, ...product.aliases].map((known) =>
          wordsOf(known).trim() && words.includes(wordsOf(known)) ? known.length : 0,
        ),
      ),
    }))
    .filter(({ length }) => length > 0)
    .sort((a, b) => b.length - a.length)
    .map(({ product }) => product);
}

/** What was typed or found as the variety, unless that says nothing new. */
export const readVariety = (text: string, product: Product) =>
  text.trim() && !sameName(text, product.name) ? text.trim() : null;

/** How well a lot fits a variety. Of what has none, we do not know what it is. */
export const varietyRank = (lot: Lot, variety: string | null) =>
  sameName(lot.variety ?? "", variety ?? "") ? 0 : lot.variety && variety ? 2 : 1;

export interface Emptied {
  change: StockChange;
  undo: StockChange[];
}

/**
 * What to take from the stock for one empty pack: what is open first, and then what has
 * to be used first. Null if there is nothing.
 */
export function takeEmpty(
  lots: Lot[],
  product: Product,
  size: number | null,
  variety: string | null = null,
): Emptied | null {
  const day = (lot: Lot) => useBy(lot, product)?.day ?? "9999";
  const [lot] = lots
    .filter((row) => row.product_id === product.id)
    .sort(
      (a, b) =>
        varietyRank(a, variety) - varietyRank(b, variety) ||
        // A pack of another size is probably another pack.
        Number(b.size === size) - Number(a.size === size) ||
        Number(b.opened) - Number(a.opened) ||
        Number(a.place === "freezer") - Number(b.place === "freezer") ||
        day(a).localeCompare(day(b)) ||
        a.added_at - b.added_at,
    );
  if (!lot) {
    return null;
  }
  const { id, amount } = lot;
  if (amount === null) {
    return {
      change: { type: "stock_remove", ids: [id] },
      undo: [{ type: "stock_restore", ids: [id] }],
    };
  }
  const counted = packs(lot);
  const inPack =
    counted && lot.opened ? counted.rest : (lot.size ?? size ?? (product.unit === "stuks" ? 1 : amount));
  const taken = Math.min(amount, inPack);
  return {
    change: { type: "stock_change", id, amount: -taken, opened: false },
    undo: [
      { type: "stock_change", id, amount: taken, opened: lot.opened },
      ...(lot.opened && lot.opened_on
        ? [{ type: "stock_edit" as const, id, opened_on: lot.opened_on }]
        : []),
    ],
  };
}

/**
 * What still has to be bought when one pack of this size is put away. Null if that is
 * nothing, so it can go off the list.
 */
export function stillToBuy(
  item: Pick<Item, "count" | "size">,
  size: number | null,
  product: Product,
): Purchase | null {
  if (item.count === null) {
    return null;
  }
  const total = item.count * (item.size ?? 1);
  const bought = item.size === null && product.unit !== "stuks" ? 1 : (size ?? item.size ?? 1);
  const left = (total - bought) / (item.size ?? 1);
  return left > 1e-6 ? purchase(Math.ceil(left - 1e-6), item.size, product) : null;
}

/** What is in a pack, for the form in which someone can change it. */
export const contentOf = (size: number | null, product: Product) =>
  size === null ? "" : formatSize(size, product.unit);
