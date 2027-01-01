/**
 * Understanding the ingredients of a site.
 *
 * What we are not sure of gets a mark, so that someone looks at it. A product that is
 * here already is only chosen when its name is the same, apart from things like plural.
 */

import { formatExact, parseLine } from "./amounts";
import type { Line } from "./IngredientFields";
import { findProduct, newId, type Product, sameName } from "./model";

const ENGLISH: [RegExp, string, number][] = [
  [/^(?:tbsps?|tablespoons?)\b\.?/i, "el", 1],
  [/^(?:tsps?|teaspoons?)\b\.?/i, "tl", 1],
  [/^cups?\b/i, "ml", 240],
  [/^(?:oz|ounces?)\b\.?/i, "g", 28],
  [/^(?:lbs?|pounds?)\b\.?/i, "g", 454],
  [/^grams?\b/i, "g", 1],
  [/^(?:milliliters?|millilitres?)\b/i, "ml", 1],
  [/^lit(?:er|re)s?\b/i, "l", 1],
  [/^cloves?(?: of)?\b/i, "teen", 1],
  [/^(?:cans?|tins?)(?: of)?\b/i, "blik", 1],
  [/^pinch(?:es)?(?: of)?\b/i, "snuf", 1],
  [/^handfuls?(?: of)?\b/i, "handvol", 1],
  [/^slices?(?: of)?\b/i, "plak", 1],
];
// A head of lettuce is one lettuce.
const WHOLE = /^(?:krop(?:pen|jes?)?|stronk(?:en|jes?)?|struik(?:en|jes?)?)\s+(?=\p{L})/iu;
const SIZES = "(?:middel)?gro(?:te|ot)|kleine?|flinke|volle|afgestreken|royale|ruime|biologische|rijpe";
const PREPARED =
  "(?:fijn|grof|klein)?(?:gesneden|gehakte?|gesnipperde?|geraspte?|geperste?|gemalen)|versgemalen|versgeperste?|uitgelekte?|geschilde?|ontdooide?";
const DESCRIPTION = new RegExp(`^(${SIZES}|halve|${PREPARED}|(?:dunne|dikke)(?= \\p{L}))\\s+(?=\\p{L})`, "iu");
/** What is done with it, at the end. Not "tonijn in olie": that is another product. */
const AT_THE_END =
  /\s+((?:,?\s*)(?:(?:fijn|grof|klein|dun|in)?(?:gesneden|gehakt|gesnipperd|geraspt|geperst)|(?:in|tot) (?:\p{L}+ ){0,2}(?:blokjes|plakjes|plakken|ringen|ringetjes|reepjes|repen|stukjes|stukken|partjes|parten|schijfjes|roosjes|kwarten)|naar smaak|naar keuze|naar wens|to taste|om (?:\p{L}+ )*(?:te )?\p{L}+en|(?:voor|ter) (?:de |het |bij |op |over |in )?(?:erbij|erover|garnering|garneren|bestrooien|bakken|serveren|invetten|bestrijken|decoratie|vorm|pan)|for (?:serving|garnish|frying)))$/iu;
const OPTIONAL = /\b(?:optioneel|eventueel|evt\.?|optional|facultatief)(?=\W|$)/iu;
/** Some sites also list what you need to cook with. That has no place on a shopping list. */
const TOOL =
  /(?:pan|pannen|vormp?|vormen|vormpjes?|bakplaat|bakplaten|ovenplaat|(?:oven|bak|voor)?scha(?:al|len|altjes?)|bakpapier|keukenpapier|aluminiumfolie|huishoudfolie|vershoudfolie|glazen|glaasjes|prikkers?|prikkertjes?|spiesen|spiesjes|deegroller|mixer|blender|keukenmachine|food ?processor|spuitzak|muffintray|kookwekker|thermometer|vijzel|appelboor|dunschiller|mandoline|ijsmachine|airfryer|tosti-ijzer|wafelijzer)$|^(?:kom|kommen|kommetjes?|eetlepel|theelepel|zeef|garde|rasp|kwast|oven|barbecue|bbq)$/iu;
const isTool = (name: string) =>
  TOOL.test(name.replace(/^\p{L}+- of /iu, "").split(/\s+(?:met|of|doorsnede|\+)\s/i)[0]!.trim());
const HEADING = /^(?:(?:voor|for)\s[^:]+:?|[^:]+:)$/iu;

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("nl").trim();

/** One form for how a word sounds with and without an ending: tomaat and tomat(en). */
const short = (word: string) =>
  word
    .replace(/([a-z])\1/g, "$1")
    .replace(/v$/, "f")
    .replace(/z$/, "s");

/** What the word can be without the ending of a plural. */
function singulars(word: string): string[] {
  if (/eieren$/.test(word)) {
    return [word.replace(/eieren$/, "ei")];
  }
  return [/^(.{2,})'s$/, /^(.{2,})en$/, /^(.{3,})s$/]
    .map((ending) => ending.exec(word)?.[1])
    .filter((found) => found !== undefined)
    .map(short);
}

/** Whether one is the plural of the other, such as tomaten and tomaat. */
export function isPlural(a: string, b: string): boolean {
  const [one, other] = [fold(a).replace(/’/g, "'").split(/\s+/), fold(b).replace(/’/g, "'").split(/\s+/)];
  const [lastOne, lastOther] = [one.pop()!, other.pop()!];
  return (
    one.join(" ") === other.join(" ") &&
    (singulars(lastOne).includes(short(lastOther)) || singulars(lastOther).includes(short(lastOne)))
  );
}

/** Find a product by a name that is the same, or only differs in number. */
function findSame(products: Product[], name: string): Product | undefined {
  const exact = findProduct(products, name);
  if (exact) {
    return exact;
  }
  const found = products.filter((product) =>
    [product.name, ...product.aliases].some((other) => fold(other) === fold(name) || isPlural(other, name)),
  );
  // With two of them it takes a person to choose.
  return found.length === 1 ? found[0] : undefined;
}

/** Write numbers and units the way parseLine knows them. */
function normalize(text: string): string {
  let line = text
    .replace(/⁄/g, "/")
    .replace(/[\u2009\u202f\u00a0]/g, " ")
    .replace(/^[-•*–▢□☐✓]\s*/, "")
    .replace(/^(?:ca\.?|circa|ongeveer|plm\.?|about|±|~)\s*(?=[\d⅛¼⅓½⅔¾])/i, "")
    // 2x ui, and 2 x 400 g is 800 g.
    .replace(/^(\d+)\s*[x×]\s*(\d+)\s*(g|gr|gram|ml)\b/i, (_, times, each, unit) => `${times * each} ${unit}`)
    .replace(/^(\d+)\s*[x×]\s+/i, "$1 ")
    .replace(/^(?:een|één) halve?\s+/i, "½ ")
    .replace(/^halve?\s+/i, "½ ")
    .replace(/^(\d+) en een halve?\s+/i, "$1½ ")
    .replace(/^(?:een|één)\s+(?=\p{L})/iu, "1 ")
    // "1 stuks teen knoflook": one of the two says what it is.
    .replace(/^([\d.,/]+)\s+(?:stuks?|st\.?)\s+(?=(?:teen|tenen|blik|pot|pak|zak|bos|bol|plak)\s)/i, "$1 ")
    // The brand of the shop itself.
    .replace(/(^|\s)(?:Jumbo(?:['’]s)?|AH)\s+(?=\p{L})/gu, "$1")
    .replace(/\s+/g, " ")
    .trim();
  const few = /^(?:een\s+)?paar\s+(?=\p{L})/iu;
  if (few.test(line)) {
    line = `2 ${line.replace(few, "")}, een paar`;
  }
  // "klein bosje koriander"
  const one = new RegExp(`^(?:${SIZES})\\s+(?=(?:bos|bosje|handvol|handje|snuf|snufje|scheut|scheutje|stuk|stukje)\\s)`, "i");
  if (one.test(line)) {
    line = `1 ${line}`;
  }
  // Nobody has to buy 3 pieces of ginger for 3 cm.
  const long = /^([\d\s.,/½-]*[\d½])\s*cm\s+(.+)$/i.exec(line);
  if (long) {
    return `${long[2]}, ${long[1]} cm`;
  }
  const start = /^([\d\s.,/⅛¼⅓½⅔¾–-]*[\d⅛¼⅓½⅔¾])\s*(.*)$/.exec(line);
  if (!start) {
    return line;
  }
  let [, number = "", rest = ""] = start;
  for (const [word, unit, factor] of ENGLISH) {
    if (word.test(rest)) {
      rest = `${unit} ${rest.replace(word, "").trim()}`;
      if (factor !== 1) {
        const amount = parseLine(`${number} ${rest}`)?.amount;
        number = amount ? formatExact(Math.round(amount * factor)) : number;
      }
      break;
    }
  }
  line = `${number} ${rest.replace(WHOLE, "")}`;
  // "2 grote tenen knoflook": the unit has to come right after the number.
  const sized = new RegExp(`^(${SIZES}|verse?)\\s+(\\p{L}+)\\s+\\p{L}`, "iu").exec(rest);
  const moved = sized && parseLine(`${number} ${rest.slice(sized[1]!.length).trim()}`);
  return moved && moved.unit !== "stuks"
    ? `${number} ${rest.slice(sized[1]!.length).trim()}, ${sized[1]!.toLowerCase()}`
    : line;
}

/** Take the text between parentheses out of a line. */
function splitParentheses(text: string): { text: string; notes: string[] } {
  const notes: string[] = [];
  const rest = text
    // (olijf)olie is one word, and a (rode) ui is red. Unlike "1 blik (400 g) bonen".
    .replace(/\((\p{L}+)\)(?=\p{L})/gu, "$1")
    .replace(/(?<=\p{L})\((\p{L}+)\)/gu, "$1")
    .replace(/^([\d\s.,/⅛¼⅓½⅔¾–-]*)\((\p{L}+e)\)\s+(?=\p{L})/u, "$1$2 ")
    .replace(/\s*\(([^()]*)\)\s*/g, (_, note: string) => {
      notes.push(note.trim());
      return " ";
    })
    .replace(/\s+,/g, ",")
    .replace(/\s+/g, " ")
    .trim();
  return { text: rest, notes: notes.filter(Boolean) };
}

interface Name {
  name: string;
  notes: string[];
  product?: Product;
}

/** Split what it is from how it is prepared. */
function readName(text: string, products: Product[]): Name {
  const notes: string[] = [];
  let name = text.replace(/[\s.,;:*]+$/, "");
  for (;;) {
    const product = findSame(products, name);
    if (product) {
      return { name: product.name, notes, product };
    }
    const before = DESCRIPTION.exec(name);
    const after = AT_THE_END.exec(name);
    if (after && after.index > 0) {
      notes.push(after[1]!.replace(/^[,\s]+/, ""));
      name = name.slice(0, after.index).replace(/[\s,]+$/, "");
    } else if (before) {
      notes.unshift(before[1]!.toLowerCase());
      name = name.slice(before[0].length);
    } else {
      break;
    }
  }
  // "olijfolie of boter": with one that we know, the other is a remark.
  const choice = /^(.+?)\s+(?:of|or)\s+(.+)$/i.exec(name);
  const first = choice && findSame(products, choice[1]!);
  if (first) {
    return { name: first.name, notes: [...notes, `of ${choice[2]}`], product: first };
  }
  return { name, notes };
}

function readOne(text: string, group: string, products: Product[]): Line | null {
  const optional = OPTIONAL.test(text);
  const required = text
    .replace(OPTIONAL, "")
    .replace(/\(\s*\)/g, "")
    .replace(/\s+,/g, ",")
    .trim();
  const split = splitParentheses(normalize(required));
  const units = products.flatMap((product) => product.units.map((unit) => unit.name).filter(Boolean));
  const parsed = parseLine(split.text, units);
  if (!parsed) {
    return /\p{L}/u.test(text)
      ? { ...EMPTY, key: newId(), name: text.slice(0, 200), optional, original: text, check: true }
      : null;
  }
  const { name, notes, product } = readName(parsed.name, products);
  const note = [...notes, parsed.note, ...split.notes, group].filter(Boolean).join(", ").slice(0, 200);
  const unit = parsed.amount === null ? "" : parsed.unit;
  const amount = parsed.amount === null ? "" : formatExact(parsed.amount);
  const check =
    !name ||
    // A number that we did not understand.
    (parsed.amount === null && /\d/.test(parsed.name)) ||
    /^[\d⅛¼⅓½⅔¾/.,x×+-]/.test(name) ||
    (!product && (name.split(" ").length > 4 || name.length > 40 || /\s(?:of|or|en|en\/of|and|\+)\s/i.test(name)));
  return {
    key: newId(),
    amount,
    unit,
    name: name || text.slice(0, 200),
    note,
    optional,
    original: text,
    ...(check && { check }),
  };
}

const EMPTY = { amount: "", unit: "", name: "", note: "", optional: false };

/** Turn the ingredients of a site into lines for the form, and say what is not food. */
export function toWebLines(
  ingredients: string[],
  products: Product[],
  /** Something without an amount can then be a heading. */
  guessed = false,
): { lines: Line[]; tools: string[] } {
  const tools: string[] = [];
  const lines: Line[] = [];
  let group = "";
  for (const text of ingredients) {
    // "Voor de saus:" says something about what comes after it.
    if (!/\d|[⅛¼⅓½⅔¾]/.test(text) && HEADING.test(text) && text.length <= 60) {
      group = text.replace(/:$/, "").trim();
      group = /^(?:voor|for)\s/i.test(group) ? group.toLowerCase() : `voor ${group.toLowerCase()}`;
      continue;
    }
    // Everybody has these as two products.
    const both = /^(?:(?:1\s+)?(?:snufje|snuf|wat|(?:een )?beetje)\s+)?(peper|zout|salt|pepper)\s*(?:en|and|&|\+)\s*(zout|(?:zwarte )?peper|salt|pepper)(.*)$/i.exec(text);
    const parts =
      both && !findProduct(products, text) ? [`${both[1]}${both[3]}`, `${both[2]}${both[3]}`] : [text];
    for (const part of parts) {
      const line = readOne(part, group, products);
      if (!line) {
        continue;
      }
      const isNew = !findProduct(products, line.name);
      if (isNew && ["", "stuks"].includes(line.unit) && isTool(line.name)) {
        tools.push(part);
      } else if (line.amount || !lines.some((other) => !other.amount && sameName(other.name, line.name))) {
        // Salt for the meat and salt for the sauce is once salt.
        const unsure = guessed && isNew && !line.amount && !/^(?:zout|peper|salt|pepper)$/i.test(line.name);
        lines.push(unsure ? { ...line, check: true } : line);
      }
    }
  }
  return { lines: lines.slice(0, 100), tools };
}
