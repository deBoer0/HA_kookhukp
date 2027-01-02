/** What the changes of the stock do. The server does the same in stock.py. */

import {
  formatPacks,
  formatStock,
  packName,
  parsePurchase,
  parseSize,
  type Purchase,
} from "./amounts";
import { addDays, today } from "./dates";
import type { Lot, Meal, Op, Place, Product, StockChange } from "./model";
import { usualSize } from "./needs";

export const PLACES: [Place, string][] = [
  ["pantry", "Kast"],
  ["fridge", "Koelkast"],
  ["freezer", "Vriezer"],
];
export const placeName = (place: Place) => PLACES.find(([value]) => value === place)![1];

/** Round up, but not for the tiny differences that calculating leaves behind. */
const packsOf = (amount: number, size: number) => Math.ceil(amount / size - 1e-6);

const isPartial = (amount: number | null, size: number | null) =>
  amount !== null && size !== null && Math.abs(amount / size - Math.round(amount / size)) > 1e-6;

/** The packs of a lot, or null if it is not in packs. */
export function packs({ size, amount, opened }: Lot): { closed: number; rest: number } | null {
  if (size === null || amount === null) {
    return null;
  }
  const closed = packsOf(amount, size) - (opened ? 1 : 0);
  return { closed, rest: opened ? amount - closed * size : 0 };
}

function isOpen({ size, amount, opened }: Lot, left: number, delta: number): boolean {
  if (size === null || amount === null) {
    return opened;
  }
  if (delta < 0) {
    return packsOf(left, size) === packsOf(amount, size) || isPartial(left, size);
  }
  return isPartial(left, size) || (opened && !isPartial(delta, size));
}

/** Since when a pack is open after a change. */
function openedOn(lot: Lot, left: number, opened: boolean): string | null {
  const day = lot.opened_on ?? null;
  // What is used up keeps its day, for when someone undoes that.
  if (left === 0 || (lot.amount === 0 && opened && day)) {
    return day;
  }
  if (!opened) {
    return null;
  }
  const after = packs({ ...lot, amount: left, opened });
  const isSamePack = lot.opened && (!after || after.closed >= packs(lot)!.closed);
  return isSamePack ? day : today();
}

function change(lot: Lot, delta: number, wanted?: boolean): Lot {
  if (lot.amount === null) {
    return lot;
  }
  const left = Math.max(0, Math.round((lot.amount + delta) * 1000) / 1000);
  const opened = (wanted ?? isOpen(lot, left, delta)) || isPartial(left, lot.size);
  return {
    ...lot,
    amount: left,
    opened,
    opened_on: openedOn(lot, left, opened),
    removed: left === 0,
  };
}

function move(lot: Lot, place: Place): Lot {
  if (lot.place === place) {
    return lot;
  }
  if (lot.place === "freezer") {
    // In the freezer the days did not count.
    return { ...lot, place, thawed_on: today(), ...(lot.opened && { opened_on: today() }) };
  }
  return { ...lot, place, thawed_on: place === "freezer" ? null : lot.thawed_on };
}

/** Show changes that the server has not confirmed yet. */
export function applyStockOps(
  stock: ReadonlyMap<string, Lot>,
  meals: ReadonlyMap<string, Meal>,
  ops: Op[],
): { stock: ReadonlyMap<string, Lot>; meals: ReadonlyMap<string, Meal> } {
  const lots = new Map(stock);
  const planned = new Map(meals);
  const update = (id: string, change: (lot: Lot) => Lot) => {
    const lot = lots.get(id);
    if (lot) {
      lots.set(id, change(lot));
    }
  };
  for (const op of ops) {
    switch (op.type) {
      case "stock_add":
        if (!lots.has(op.id)) {
          const { id, product_id, name = null, size, amount, place } = op;
          const opened = op.opened || isPartial(amount, size);
          lots.set(id, {
            id,
            product_id,
            name,
            size,
            amount,
            place,
            opened,
            opened_on: opened ? today() : null,
            best_before: op.best_before ?? null,
            variety: op.variety ?? null,
            thawed_on: null,
            added_at: Date.now() / 1000,
            removed: false,
            rev: 0,
          });
        }
        break;
      case "stock_change":
        update(op.id, (lot) => change(lot, op.amount, op.opened));
        break;
      case "stock_edit":
        update(op.id, (lot) => ({
          ...move(lot, op.place ?? lot.place),
          ...(op.best_before !== undefined && { best_before: op.best_before }),
          ...(op.opened_on !== undefined && { opened_on: op.opened_on }),
          ...(op.variety !== undefined && { variety: op.variety }),
        }));
        break;
      case "stock_move": {
        const lot = lots.get(op.id);
        if (!lot || lots.has(op.new_id)) {
          break;
        }
        const moved = { ...move(lot, op.place), best_before: op.best_before };
        if (op.amount === null || lot.amount === null || op.amount >= lot.amount) {
          lots.set(op.id, moved);
        } else {
          const stays = change(lot, -op.amount);
          // If all that stays is closed, the open pack is the one that moved.
          const opened = isPartial(op.amount, lot.size) || (lot.opened && !stays.opened);
          lots.set(op.id, stays);
          lots.set(op.new_id, {
            ...moved,
            id: op.new_id,
            amount: op.amount,
            opened,
            opened_on: opened ? (moved.opened_on ?? today()) : null,
            rev: 0,
          });
        }
        break;
      }
      case "stock_remove":
      case "stock_restore":
        op.ids.forEach((id) =>
          update(id, (lot) => ({ ...lot, removed: op.type === "stock_remove" })),
        );
        break;
      case "cook": {
        const meal = planned.get(op.id);
        if (meal && meal.cooked !== op.cooked) {
          planned.set(op.id, { ...meal, cooked: op.cooked });
          for (const { id, amount } of op.takes) {
            update(id, (lot) =>
              amount === null
                ? { ...lot, removed: op.cooked }
                : change(lot, op.cooked ? -amount : amount),
            );
          }
        }
        break;
      }
    }
  }
  return { stock: lots, meals: planned };
}

/** Until when to use it, and whether that is because it is open. */
export function useBy(lot: Lot, product?: Product): { day: string; opened: boolean } | null {
  const { best_before, opened_on, opened, place } = lot;
  const days = product?.opened_days;
  const open = opened && opened_on && days && place !== "freezer" ? addDays(opened_on, days) : null;
  if (open && (!best_before || open < best_before)) {
    return { day: open, opened: true };
  }
  return best_before ? { day: best_before, opened: false } : null;
}

/** What we put away when this was bought. */
export function toLot(bought: Purchase, product: Product): Pick<Lot, "size" | "amount"> {
  const { count } = bought;
  // 4 of something in grams are 4 packs, probably of the usual size.
  const size = bought.size ?? (product.unit === "stuks" ? null : usualSize(product));
  if (!product.counted || count === null || (size === null && product.unit !== "stuks")) {
    return { size: null, amount: null };
  }
  return { size, amount: count * (size ?? 1) };
}

/**
 * What someone finds in the cupboard. Less than a pack that is not a size that
 * we know, such as 250 g of rice that comes in packs of 1 kg, is an open pack.
 */
export function toFoundLot(
  found: Purchase,
  product: Product,
): Pick<Lot, "size" | "amount"> & { opened?: boolean } {
  const lot = toLot(found, product);
  const usual = usualSize(product);
  const known = product.units.some((unit) => unit.amount === lot.size);
  return found.count === 1 && lot.size !== null && !known && usual !== null && lot.size < usual
    ? { size: usual, amount: lot.size, opened: true }
    : lot;
}

/** What we put away of something on the list, which can have only a text. */
export function readQuantity(bought: Purchase, product: Product): Pick<Lot, "size" | "amount"> {
  if (bought.count !== null || !bought.quantity.trim()) {
    return toLot(bought, product);
  }
  const read = parsePurchase(bought.quantity, usualSize(product), product);
  const lot = toLot(read, product);
  // An amount that a recipe asked for, such as 330 g, is not a size that is sold.
  const sold = read.count !== 1 || product.units.some((unit) => unit.amount === lot.size);
  return sold ? lot : { size: null, amount: lot.amount };
}

/** How much there is of one product, or null if that is not known. */
export const totalOf = (lots: Lot[]): number | null =>
  lots.reduce<number | null>(
    (sum, { amount }) => (sum === null || amount === null ? null : sum + amount),
    0,
  );

/** Nobody measures half a gram. */
export const formatRounded = (amount: number, product: Product) =>
  formatStock(
    product.unit === "stuks" ? Math.round(amount * 10) / 10 : Math.round(amount) || amount,
    product,
  );

/** An open pack is an estimate, because some of it also goes without a recipe. */
export function formatTotal(lots: Lot[], product: Product): string {
  const total = totalOf(lots);
  const size = lots[0]?.size ?? null;
  // Garlic that nobody touched is in bulbs.
  if (total !== null && size !== null && packName(size, product)) {
    if (lots.every((lot) => lot.size === size && !lot.opened)) {
      return formatPacks(Math.round(total / size), size, product);
    }
  }
  const about = lots.some((lot) => lot.opened) ? "± " : "";
  return total === null ? "in huis" : about + formatRounded(total, product);
}

/** Such as Penne and Spaghetti, for pasta. */
export const varietiesOf = (lots: Lot[]): string[] => [
  ...new Set(lots.flatMap(({ variety }) => variety || [])),
];

/** Such as 2 dicht, 1 open. */
export function describePacks(lots: Lot[]): string {
  let closed = 0;
  let open = 0;
  for (const lot of lots) {
    const counted = packs(lot);
    closed += counted?.closed ?? 0;
    open += counted && lot.opened ? 1 : 0;
  }
  return [closed > 0 && `${closed} dicht`, open > 0 && `${open} open`].filter(Boolean).join(", ");
}

/**
 * Read how much there is in total, such as 3 tenen, 1 bol or 200 g. Null means
 * that it cannot be read.
 */
export function readTotal(text: string, product: Product): number | null {
  if (/^\s*0([.,]0*)?(\s|$)/.test(text)) {
    return 0;
  }
  const { count, size } = parsePurchase(text, null, product);
  return (
    parseSize(text, product.unit, product.teaspoon) ??
    (count !== null && size !== null ? count * size : null)
  );
}

/** What to change to have this much. What is open goes first. */
export function changesToTotal(lots: Lot[], wanted: number): StockChange[] {
  let delta = wanted - (totalOf(lots) ?? wanted);
  const inOrder = [...lots].sort((a, b) => Number(b.opened) - Number(a.opened));
  const changes: StockChange[] = [];
  for (const { id, amount } of inOrder) {
    const part = Math.max(delta, -(amount ?? 0));
    if (Math.abs(part) > 1e-6) {
      changes.push({ type: "stock_change", id, amount: part });
      delta -= part;
    }
  }
  return changes;
}

/** Whether there is only an open pack left. */
export const isLastOpened = (lots: Lot[]) =>
  lots.length > 0 && lots.every((lot) => packs(lot)?.closed === 0 && lot.opened);

/** Whether it is time to buy this, as someone has set it. The server decides the same way. */
export function isLow(product: Product, lots: Lot[]): boolean {
  if (product.reorder === "never" || product.always_there) {
    return false;
  }
  if (lots.length === 0) {
    return true;
  }
  if (product.reorder === "empty" || lots.some(({ amount }) => amount === null)) {
    return false;
  }
  if (product.reorder === "one") {
    // Without a size it is one pack, or it is counted by the piece.
    const count = ({ size, amount }: Lot) =>
      size !== null || product.unit === "stuks" ? packsOf(amount!, size ?? 1) : 1;
    return lots.reduce((total, lot) => total + count(lot), 0) <= 1;
  }
  return product.reorder === "opened"
    ? lots.every((lot) => packs(lot)?.closed === 0)
    : lots.reduce((total, { amount }) => total + amount!, 0) < (product.minimum ?? 0);
}
