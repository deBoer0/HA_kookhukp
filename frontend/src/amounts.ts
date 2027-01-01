/** Reading, scaling and showing amounts, the way people write them in recipes. */

export type BaseUnit = "g" | "ml" | "stuks";

interface Unit {
  name: string;
  plural?: string;
  /** Other ways to write it. */
  also?: string[];
  /** What a product that is new to us is probably counted in. */
  base: BaseUnit;
  /** Whether "snufje zout" without a number means one of them. */
  countable?: boolean;
}

const UNITS: Unit[] = [
  { name: "g", also: ["gr", "gram"], base: "g" },
  { name: "kg", also: ["kilo", "kilogram"], base: "g" },
  { name: "ml", also: ["milliliter"], base: "ml" },
  { name: "cl", also: ["centiliter"], base: "ml" },
  { name: "dl", also: ["deciliter"], base: "ml" },
  { name: "l", also: ["liter"], base: "ml" },
  { name: "el", also: ["eetlepel", "eetlepels"], base: "ml" },
  { name: "tl", also: ["theelepel", "theelepels"], base: "ml" },
  { name: "stuks", also: ["stuk", "st"], base: "stuks" },
  { name: "teen", plural: "tenen", also: ["teentje", "teentjes"], base: "stuks", countable: true },
  { name: "plak", plural: "plakken", also: ["plakje", "plakjes", "sneetje", "sneetjes", "snee", "sneeën"], base: "stuks", countable: true },
  { name: "blik", plural: "blikken", also: ["blikje", "blikjes"], base: "g", countable: true },
  { name: "pot", plural: "potten", also: ["potje", "potjes"], base: "g", countable: true },
  { name: "pak", plural: "pakken", base: "g", countable: true },
  { name: "pakje", plural: "pakjes", base: "g", countable: true },
  { name: "zak", plural: "zakken", base: "g", countable: true },
  { name: "zakje", plural: "zakjes", base: "g", countable: true },
  { name: "fles", plural: "flessen", also: ["flesje", "flesjes"], base: "ml", countable: true },
  { name: "vel", plural: "vellen", also: ["velletje", "velletjes"], base: "stuks" },
  { name: "bakje", plural: "bakjes", base: "g", countable: true },
  { name: "blokje", plural: "blokjes", base: "stuks", countable: true },
  {
    name: "bol",
    plural: "bollen",
    also: ["bolletje", "bolletjes"],
    base: "stuks",
    countable: true,
  },
  { name: "bos", plural: "bossen", also: ["bosje", "bosjes"], base: "stuks", countable: true },
  { name: "takje", plural: "takjes", base: "stuks", countable: true },
  { name: "blaadje", plural: "blaadjes", base: "stuks", countable: true },
  { name: "stengel", plural: "stengels", also: ["stengeltje", "stengeltjes", "steel", "stelen"], base: "stuks" },
  { name: "handvol", also: ["handje", "handjes"], base: "g", countable: true },
  { name: "snuf", plural: "snufjes", also: ["snufje"], base: "g", countable: true },
  { name: "mespunt", plural: "mespunten", also: ["mespuntje"], base: "g", countable: true },
  { name: "scheut", plural: "scheutjes", also: ["scheutje"], base: "ml", countable: true },
];

export const UNIT_NAMES = UNITS.map((unit) => unit.name);

const findUnit = (word: string) => {
  const wanted = word.toLocaleLowerCase("nl").replace(/\.$/, "");
  return UNITS.find(
    (unit) => unit.name === wanted || unit.plural === wanted || unit.also?.includes(wanted),
  );
};

/** The way we store a unit; one that we do not know stays as it was typed. */
export const unitName = (word: string) => findUnit(word)?.name ?? word.trim();

export const isUnit = (word: string) => findUnit(word) !== undefined;

export const baseUnitFor = (unit: string): BaseUnit => findUnit(unit)?.base ?? "stuks";

const FRACTIONS: [string, number][] = [
  ["⅛", 1 / 8],
  ["¼", 1 / 4],
  ["⅓", 1 / 3],
  ["½", 1 / 2],
  ["⅔", 2 / 3],
  ["¾", 3 / 4],
];
const NUMBER = String.raw`\d+\s+\d+\/\d+|\d+\/\d+|\d*\s?[⅛¼⅓½⅔¾]|\d+(?:[.,]\d+)?`;

/** Returns null if this is not an amount above zero. */
export function parseAmount(text: string): number | null {
  const input = text.trim();
  if (!new RegExp(`^(?:${NUMBER})$`).test(input)) {
    return null;
  }
  let value: number;
  const fraction = FRACTIONS.find(([sign]) => input.endsWith(sign));
  const divided = /^(?:(\d+)\s+)?(\d+)\/(\d+)$/.exec(input);
  if (fraction) {
    value = Number(input.slice(0, -1).trim()) + fraction[1];
  } else if (divided) {
    value = Number(divided[1] ?? 0) + Number(divided[2]) / Number(divided[3]);
  } else if (/^[1-9]\d{0,2}\.\d{3}$/.test(input)) {
    // 1.000 is a thousand in Dutch.
    value = Number(input.replace(".", ""));
  } else {
    value = Number(input.replace(",", "."));
  }
  return Number.isFinite(value) && value > 0 && value <= 1e6 ? value : null;
}

export interface ParsedLine {
  amount: number | null;
  unit: string;
  name: string;
  note: string;
}

/** Read a line of a recipe, such as "2 el olijfolie" or "1 ui, gesnipperd". */
export function parseLine(line: string, ownUnits: string[] = []): ParsedLine | null {
  let rest = line.replace(/^\s*[-•*–]\s+/, "").trim();
  let amount: number | null = null;
  let unit = "";
  const notes: string[] = [];

  const range = new RegExp(`^(${NUMBER})\\s*(?:-|–|à|tot)\\s*(${NUMBER})(?!\\d)`).exec(rest);
  const single = new RegExp(`^(${NUMBER})(?![\\d/])`).exec(rest);
  const number = range ?? single;
  if (number) {
    // With "2-3 tenen" it is better to have one too many in the house.
    amount = parseAmount(number[2] ?? number[1]!);
    if (amount !== null) {
      rest = rest.slice(number[0].length).trim();
      if (range) {
        notes.push(`${range[1]} tot ${range[2]}`);
      }
    }
  }

  const [, word = "", after = ""] = /^(\S+)\s+(.+)$/.exec(rest) ?? [];
  const own = ownUnits.find((name) => name.toLowerCase() === word.toLowerCase());
  const known = findUnit(word);
  if (word && amount !== null && (own || known)) {
    unit = own ?? known!.name;
    rest = after;
  } else if (word && known?.countable) {
    amount = 1;
    unit = known.name;
    rest = after;
  } else if (amount !== null) {
    unit = "stuks";
  }

  const comma = /,\s/.exec(rest);
  if (comma) {
    notes.push(rest.slice(comma.index + 1).trim());
    rest = rest.slice(0, comma.index);
  }
  const name = rest.trim().slice(0, 200);
  return name ? { amount, unit, name, note: notes.join(", ").slice(0, 200) } : null;
}

/** The exact number, for text that can be changed. */
export const formatExact = (value: number) =>
  value.toLocaleString("nl-NL", { maximumFractionDigits: 3, useGrouping: false });

const roundTo = (value: number, step: number) => Math.round(value / step) * step;

/**
 * Show an amount for a number of servings.
 *
 * What was entered is shown as it is. A calculated amount is rounded to
 * something that can be measured in a kitchen.
 */
export function formatAmount(amount: number | null, unit: string, factor = 1): string {
  if (amount === null) {
    return "";
  }
  let value = amount * factor;
  let shown = unit;
  if (factor !== 1) {
    if ((unit === "kg" || unit === "l") && value < 1) {
      value *= 1000;
      shown = unit === "kg" ? "g" : "ml";
    }
    if (shown === "g" || shown === "ml") {
      value =
        value >= 100 ? roundTo(value, 5) : value >= 10 ? Math.round(value) : roundTo(value, 0.5);
      value = Math.max(value, 0.5);
    } else if (["kg", "l", "dl", "cl"].includes(shown)) {
      value = Math.max(roundTo(value, 0.05), 0.05);
    } else {
      value = roundToFraction(value);
    }
  }
  const number = ["kg", "l", "dl", "cl"].includes(shown) ? formatExact(value) : fractional(value);
  if (shown === "stuks" || !shown) {
    return number;
  }
  const plural = value > 1 ? findUnit(shown)?.plural : undefined;
  return `${number} ${plural ?? shown}`;
}

function roundToFraction(value: number): number {
  if (value >= 10) {
    return Math.round(value);
  }
  const whole = Math.floor(value);
  const parts = [0, ...FRACTIONS.map(([, part]) => part), 1]
    // An eighth only matters next to nothing.
    .filter((part) => part !== 1 / 8 || whole === 0)
    .filter((part) => part !== 0 || whole > 0);
  return (
    whole +
    parts.reduce((best, part) =>
      Math.abs(value - whole - part) < Math.abs(value - whole - best) ? part : best,
    )
  );
}

function fractional(value: number): string {
  const whole = Math.floor(value);
  const sign = FRACTIONS.find(([, part]) => Math.abs(value - whole - part) < 0.005)?.[0];
  return sign ? `${whole || ""}${sign}` : formatExact(value);
}

/** What one of each unit is in grams or milliliters, which is about the same. */
const MEASURES: Record<string, number> = {
  g: 1,
  kg: 1000,
  ml: 1,
  cl: 10,
  dl: 100,
  l: 1000,
  el: 15,
  tl: 5,
};
const PACKAGES = ["blik", "pot", "pak", "pakje", "zak", "zakje", "bakje", "fles", "bol"];
/** What is in a pack of something that is counted, such as 8 cloves in a bulb of garlic. */
const PIECES = ["teen", "plak", "blokje", "takje", "blaadje"];

export interface Sized {
  unit: BaseUnit;
  /** The sizes in which it is sold, with or without a name. */
  units: { name: string; amount: number }[];
  /** The weight in grams. Without it we count it like water. */
  teaspoon?: number | null;
}

export type Converted =
  | { type: "amount"; value: number }
  | { type: "packages"; value: number }
  /** There is no telling how much this is, such as 2 tenen of something in grams. */
  | { type: "unknown" };

/** Express an amount of a recipe in the unit in which the product is counted. */
export function convert(amount: number, unit: string, product: Sized): Converted {
  const own = product.units.find((size) => size.name && size.name === unit);
  if (own) {
    return { type: "amount", value: amount * own.amount };
  }
  const measure = MEASURES[unit];
  if (product.unit === "stuks" ? unit === "stuks" : measure !== undefined) {
    const byWeight = product.unit === "g" && unit !== "g" && unit !== "kg";
    // Water is 5 g per teaspoon, and most spices are a lot less.
    const weight = byWeight ? (product.teaspoon || 5) / 5 : 1;
    return { type: "amount", value: amount * (measure ?? 1) * weight };
  }
  const hasPieces = product.unit === "stuks" && product.units.some((size) => size.amount > 1);
  if (hasPieces && PIECES.includes(unit)) {
    return { type: "amount", value: amount };
  }
  return PACKAGES.includes(unit) ? { type: "packages", value: amount } : { type: "unknown" };
}

/** Show a size, such as 350 g or 1,5 l. */
export function formatSize(amount: number, unit: BaseUnit): string {
  if (unit !== "stuks" && amount >= 1000) {
    return `${formatExact(amount / 1000)} ${unit === "g" ? "kg" : "l"}`;
  }
  return `${formatExact(amount)} ${unit}`;
}

const formatNamed = (count: number, name: string) =>
  `${formatExact(count)} ${(count > 1 && findUnit(name)?.plural) || name}`;

/**
 * The name of a pack of something that is counted, such as bol. In grams the
 * size tells more, and a name that two sizes share does not tell which one it is.
 */
export function packName(size: number, { unit, units }: Sized): string | undefined {
  const name = units.find((known) => known.amount === size)?.name;
  const isClear = units.filter((known) => known.name === name).length === 1;
  return unit === "stuks" && name && size > 1 && isClear && findUnit(name) ? name : undefined;
}

/** Whether this is garlic: bought in bulbs, used in cloves. */
export const isInCloves = ({ unit, units }: Sized) =>
  unit === "stuks" && units.some(({ name, amount }) => name === "bol" && amount > 1);

/** Show an amount of a product: like a size, but garlic is in cloves. */
export const formatStock = (amount: number, product: Sized & { leftover?: boolean }) =>
  product.leftover
    ? `${formatAmount(amount, "")} ${amount === 1 ? "portie" : "porties"}`
    : isInCloves(product)
      ? formatNamed(amount, "teen")
      : formatSize(amount, product.unit);

/** Show a number of packs, such as 2 bollen or 2 × 400 g. */
export function formatPacks(count: number, size: number, product: Sized): string {
  const name = packName(size, product);
  return name ? formatNamed(count, name) : `${count} × ${formatStock(size, product)}`;
}

/** Read a size. Without a unit it is in the unit of the product. */
export function parseSize(
  text: string,
  unit: BaseUnit,
  teaspoon: number | null = null,
): number | null {
  const [, number = "", word = ""] = /^([\d\s.,/⅛¼⅓½⅔¾]+)\s*(\S*)$/.exec(text.trim()) ?? [];
  const amount = parseAmount(number);
  if (amount === null) {
    return null;
  }
  const typedUnit = word ? unitName(word) : unit;
  if (unit === "stuks" && PIECES.includes(typedUnit)) {
    return amount;
  }
  const converted = convert(amount, typedUnit, {
    unit,
    units: [],
    teaspoon,
  });
  return converted.type === "amount" ? converted.value : null;
}

/** How much to buy. Without a count the quantity is only a text. */
export interface Purchase {
  quantity: string;
  count: number | null;
  /** In the unit of the product; null for loose ones. */
  size: number | null;
}

export function formatPurchase(count: number, size: number | null, product: Sized): string {
  if (size === null) {
    const loose = formatStock(count, product);
    return loose === formatSize(count, product.unit) ? String(count) : loose;
  }
  return count === 1 && !packName(size, product)
    ? formatStock(size, product)
    : formatPacks(count, size, product);
}

export const purchase = (count: number, size: number | null, product: Sized): Purchase => ({
  quantity: formatPurchase(count, size, product),
  count,
  size,
});

/** Read packages, such as 4 blikken or 4 blikken van 400 gr. */
function parsePackages(text: string, chosen: number | null, product: Sized): Purchase | null {
  const [, times = "1", word = "", rest = ""] =
    /^(\d{1,4})?\s*(\p{L}+)\.?(?:\s+(?:van|à|a)(?=\s))?\s*(.*)$/iu.exec(text) ?? [];
  const count = Number(times);
  const name = unitName(word);
  if (!PACKAGES.includes(name) || count === 0) {
    return null;
  }
  const named = product.units.find((unit) => unit.name === name)?.amount;
  // A bulb is never one clove, also if no size was chosen.
  const only =
    product.unit === "stuks" && product.units.length === 1 ? product.units[0]!.amount : null;
  const size = rest ? parseSize(rest, product.unit) : (named ?? chosen ?? only);
  // Without a size, a package of something in grams can be anything.
  return size === null && (rest || product.unit !== "stuks")
    ? null
    : purchase(count, size, product);
}

/**
 * Read what someone typed as quantity, such as 2, 500 g or 2 x 1,5 l. The size
 * is what was chosen next to it, for when the text is only a number.
 */
export function parsePurchase(
  text: string,
  size: number | null,
  product: Sized | undefined,
): Purchase {
  const typed = text.trim();
  if (!product) {
    return { quantity: typed, count: null, size: null };
  }
  if (!typed) {
    return size === null ? { quantity: "", count: null, size: null } : purchase(1, size, product);
  }
  const [, times, rest] = /^(\d{1,4})\s*[x×*]\s*(.+)$/i.exec(typed) ?? [];
  if (times && rest) {
    const typedSize = parseSize(rest, product.unit);
    return typedSize !== null && Number(times) > 0
      ? purchase(Number(times), typedSize, product)
      : { quantity: typed, count: null, size: null };
  }
  const packed = parsePackages(typed, size, product);
  if (packed) {
    return packed;
  }
  // Nobody buys 500 packs, so that is in grams.
  const isCount = /^\d+$/.test(typed) && (product.unit === "stuks" || Number(typed) < 50);
  if (isCount && Number(typed) > 0 && Number(typed) <= 10000) {
    return purchase(Number(typed), size, product);
  }
  const typedSize = parseSize(typed, product.unit);
  if (typedSize === null) {
    return { quantity: typed, count: null, size: null };
  }
  const sold = product.units.some((known) => known.amount === typedSize);
  return product.unit === "stuks" && !sold && Number.isInteger(typedSize)
    ? purchase(typedSize, null, product)
    : purchase(1, typedSize, product);
}

/** Buy both. */
export function addPurchases(a: Purchase, b: Purchase, product: Sized): Purchase {
  if (a.count !== null && b.count !== null && a.size === b.size) {
    return purchase(a.count + b.count, a.size, product);
  }
  if (!a.quantity || !b.quantity) {
    return a.quantity ? a : b;
  }
  return { quantity: `${a.quantity} + ${b.quantity}`.slice(0, 100), count: null, size: null };
}
