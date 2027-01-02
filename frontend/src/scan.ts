/** What a barcode means for the stock and the shopping list. */

import { formatSize, parseSize, purchase, type Purchase } from "./amounts";
import { packs, useBy } from "./lots";
import type { Barcode, Item, Lot, Op, Product, StockChange } from "./model";

/** Show changes that the server has not confirmed yet. */
export function applyBarcodeOps(
  barcodes: ReadonlyMap<string, Barcode>,
  ops: Op[],
): ReadonlyMap<string, Barcode> {
  const result = new Map(barcodes);
  for (const op of ops) {
    if (op.type === "barcode") {
      const { id, product_id, size } = op;
      const rev = result.get(id)?.rev ?? 0;
      result.set(id, { id, product_id, size, removed: product_id === null, rev });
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
}

export const foodUrl = (code: string) =>
  `https://world.openfoodfacts.org/api/v2/product/${code}?fields=product_name,product_name_nl,quantity,brands`;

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
  return name ? { name, brand: field("brands").split(",")[0]!.trim(), content } : null;
}

const wordsOf = (text: string) =>
  ` ${text.toLocaleLowerCase("nl").replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;

/** Our products of which the name is in that on the pack, the most precise ones first. */
export function matchProducts(products: Product[], name: string): Product[] {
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
    .slice(0, 4)
    .map(({ product }) => product);
}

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
): Emptied | null {
  const day = (lot: Lot) => useBy(lot, product)?.day ?? "9999";
  const [lot] = lots
    .filter((row) => row.product_id === product.id)
    .sort(
      (a, b) =>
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
