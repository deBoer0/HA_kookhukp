/**
 * Finding the recipe in a web page.
 *
 * Most sites describe a recipe for search engines, in the words of schema.org/Recipe.
 * That is what we read first. Without it we look for the headings that a person would
 * look for. Nothing here decides what an ingredient means: see webingredient.ts.
 */

import { isUnit, parseAmount } from "./amounts";
import type { Kind } from "./model";

/** A recipe as the site has it, in text. */
export interface WebRecipe {
  name: string;
  /** Null if the site does not say for how many people it is. */
  servings: number | null;
  /** What the site says instead, such as "1 taart". */
  yields: string;
  minutes: number | null;
  ingredients: string[];
  steps: string[];
  kinds: Kind[];
  /** Whether we went by the headings, so that other text can be between it. */
  guessed?: boolean;
}

type Node = Record<string, unknown>;

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asList = (value: unknown): unknown[] =>
  Array.isArray(value) ? value.flatMap(asList) : value === undefined || value === null ? [] : [value];

const BLOCKS =
  "address,article,aside,blockquote,br,dd,div,dl,dt,figcaption,figure,footer,form,h1,h2,h3,h4,h5,h6,header,hr,li,main,nav,ol,p,section,table,td,th,tr,ul,button,label,option";

/** The text of a part of a page, with a new line where a person sees one. */
function textOf(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  copy.querySelectorAll("script,style,noscript,template,svg,iframe").forEach((other) => other.remove());
  copy.querySelectorAll(BLOCKS).forEach((block) => {
    block.before("\n");
    block.after("\n");
  });
  return clean(copy.textContent ?? "");
}

const clean = (text: string) =>
  text
    .replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, "")
    .split(/[\r\n\u2028\u2029]+/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");

const parseHtml = (html: string) => new DOMParser().parseFromString(html, "text/html");

/** Text in the data of a site can have tags and entities in it, sometimes twice. */
function plain(value: unknown): string {
  if (typeof value !== "string" && typeof value !== "number") {
    return "";
  }
  let text = String(value);
  for (let times = 0; times < 2 && /&(?:#\w+|\w+);|<\/?[a-z][^>]*>/i.test(text); times++) {
    // Line breaks in data mean something, unlike in a page.
    text = textOf(parseHtml(text.replace(/\r?\n/g, "<br>")).body);
  }
  return clean(text);
}

const oneLine = (value: unknown) => plain(value).replace(/\n/g, " ");

/** Read JSON, also with the mistakes that sites make in it. */
function readJson(text: string): unknown {
  const json = text
    .trim()
    .replace(/^(?:<!--|\/\*\s*<!\[CDATA\[\s*\*\/|\/\/\s*<!\[CDATA\[|<!\[CDATA\[)/, "")
    .replace(/(?:-->|\/\*\s*\]\]>\s*\*\/|\/\/\s*\]\]>|\]\]>)$/, "")
    .replace(/;\s*$/, "");
  try {
    return JSON.parse(json);
  } catch {
    // Real line breaks inside of a text, or a comma too many.
  }
  const mended = json.replace(/"(?:[^"\\]|\\[\s\S])*"|,(?=\s*[}\]])/g, (part) =>
    part === ","
      ? ""
      : part
          .replace(/\n/g, "\\n")
          .replace(/[\u0000-\u001f]/g, " ")
          .replace(/\\(?!["\\/bfnrtu])/g, "\\\\"),
  );
  try {
    return JSON.parse(mended);
  } catch {
    return undefined;
  }
}

const isRecipe = (node: Node) =>
  asList(node["@type"]).some((type) => /(?:^|[/:#])recipe$/i.test(String(type)));

/** All recipes in the data of the page, wherever they are in it. */
function fromJson(page: Document): Node[] {
  const found: Node[] = [];
  const byId = new Map<string, Node>();
  const visit = (value: unknown, depth: number) => {
    if (depth > 30) {
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((other) => visit(other, depth + 1));
    } else if (isNode(value)) {
      const id = value["@id"];
      if (typeof id === "string" && Object.keys(value).length > 1) {
        byId.set(id, value);
      }
      if (isRecipe(value)) {
        found.push(value);
      }
      Object.values(value).forEach((other) => visit(other, depth + 1));
    }
  };
  page
    .querySelectorAll('script[type*="ld+json" i]')
    .forEach((script) => visit(readJson(script.textContent ?? ""), 0));
  // The steps can be somewhere else in the data, with only a reference here.
  const resolve = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(resolve)
      : isNode(value) && typeof value["@id"] === "string" && Object.keys(value).length === 1
        ? (byId.get(value["@id"]) ?? value)
        : value;
  return found.map((node) =>
    Object.fromEntries(Object.entries(node).map(([key, value]) => [key, resolve(value)])),
  );
}

/** The same words, but in the attributes of the page itself. */
function fromAttributes(page: Document): Node[] {
  const roots = page.querySelectorAll(
    '[itemtype*="schema.org/Recipe" i], [typeof~="Recipe"], [typeof~="schema:Recipe"]',
  );
  return [...roots].map((root) => {
    const all = (name: string) => [
      ...root.querySelectorAll(`[itemprop~="${name}"], [property~="${name}"], [property~="schema:${name}"]`),
    ];
    const value = (element: Element) =>
      element.getAttribute("content") || element.getAttribute("datetime") || textOf(element);
    const first = (name: string) => all(name).map(value).find(Boolean);
    return {
      name: first("name"),
      recipeYield: first("recipeYield"),
      totalTime: first("totalTime"),
      prepTime: first("prepTime"),
      cookTime: first("cookTime"),
      recipeCategory: all("recipeCategory").map(value),
      recipeIngredient: [...all("recipeIngredient"), ...all("ingredients")].map((element) =>
        // One element can have all of them.
        element.querySelector("li") ? textOf(element) : textOf(element).replace(/\n/g, " "),
      ),
      recipeInstructions: all("recipeInstructions").map(textOf),
    };
  });
}

function ingredientTexts(node: Node): string[] {
  const values = node.recipeIngredient ?? node.ingredients;
  // Some sites make an object with numbers of the list.
  const list = isNode(values) && !("@type" in values) && !("name" in values) ? Object.values(values) : asList(values);
  return list.flat().flatMap((value) => {
    if (!isNode(value)) {
      return plain(value).split("\n").filter(Boolean);
    }
    const amount = value.value ?? value.amount ?? value.quantity;
    const parts = isNode(amount)
      ? [amount.value, amount.unitText ?? amount.unitCode, value.name]
      : [amount, value.unitText ?? value.unitCode ?? value.unit, value.name ?? value.text];
    const text = parts.map(oneLine).filter(Boolean).join(" ");
    return text ? [text] : [];
  });
}

function stepTexts(value: unknown, depth = 0): string[] {
  if (depth > 10) {
    return [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((other) => stepTexts(other, depth + 1));
  }
  if (!isNode(value)) {
    return plain(value).split("\n").filter(Boolean);
  }
  const name = oneLine(value.name);
  const inner = value.itemListElement ?? value.steps ?? value.item;
  const isSection = /section/i.test(String(value["@type"]));
  const own = stepTexts(value.text ?? value.description, depth + 1);
  // Tips can be next to the text of a step. A section has only steps.
  const steps = own.length > 0 && !isSection ? own : [...own, ...stepTexts(inner, depth + 1)];
  if (steps.length === 0) {
    return name ? [name] : [];
  }
  const same = (text: string) => text.replace(/[\s.…:]+/g, " ").trim().toLowerCase();
  // The name of a step is often the beginning of its text.
  const adds = name && !same(steps.join(" ")).startsWith(same(name)) && !ONLY_A_NUMBER.test(name);
  const isList = /^(?:ItemList|HowTo)$/i.test(String(value["@type"]));
  return adds && !isList ? [`${name.replace(/[:.]$/, "")}: ${steps[0]}`, ...steps.slice(1)] : steps;
}

const ONLY_A_NUMBER = /^(?:(?:stap|step)\s*)?\d+\s*[.:)]?$/i;

function cleanSteps(steps: string[]): string[] {
  return steps
    // The name of all steps together says nothing about the first one.
    .map((step) => step.replace(/^([^:]{3,30}):\s+/, (all, name: string) => (METHOD.test(name) || /^bereidingsstappen$/i.test(name) ? "" : all)))
    .flatMap((step) => step.split(/\s+(?=(?:Stap|Step) \d{1,2}\s*[:.])/))
    .flatMap((step) =>
      // "1. Snijd de ui. 2. Bak de ui." in one piece.
      /^1[.)]\s/.test(step) && /\s2[.)]\s+\p{Lu}/u.test(step) ? step.split(/\s+(?=\d{1,2}[.)]\s+\p{Lu})/u) : [step],
    )
    .map((step) =>
      step
        .replace(/^(?:stap|step)\s*\d+\s*(?:[.:)–-]\s*|$)/i, "")
        .replace(/^(?:stap|step)\s*\d+\s+(?=\p{Lu})/iu, "")
        .replace(/^\d{1,2}[.)]\s+/, "")
        .trim(),
    )
    .filter((step) => step && !ONLY_A_NUMBER.test(step));
}

/** Read a duration such as PT1H30M, or "1 uur en 30 minuten". */
export function readMinutes(value: unknown): number | null {
  const text = oneLine(isNode(value) ? (value.maxValue ?? value.value) : value);
  const iso = /^-?P(?:(\d+(?:[.,]\d+)?)D)?(?:T?(?:(\d+(?:[.,]\d+)?)H)?(?:(\d+(?:[.,]\d+)?)M)?(?:(\d+(?:[.,]\d+)?)S)?)?$/i.exec(
    // Some have years and months of zero too.
    text.replace(/\s/g, "").replace(/^P0+Y/i, "P").replace(/^P0+M(?=.*T)/i, "P"),
  );
  const number = (part: string | undefined) => Number((part ?? "0").replace(",", "."));
  let minutes: number;
  if (iso) {
    minutes = number(iso[1]) * 1440 + number(iso[2]) * 60 + number(iso[3]) + number(iso[4]) / 60;
  } else if (/^\d+$/.test(text)) {
    minutes = Number(text);
  } else {
    const hours = /(\d+(?:[.,]\d+)?|\d*\s?½|\d+\s+1\/2)\s*(?:uur|uren|u\b|hours?|hrs?\b|h\b)/i.exec(text);
    const mins = /(\d+)\s*(?:min|m\b)/i.exec(text);
    minutes = (hours ? (parseAmount(hours[1]!) ?? 0) : 0) * 60 + (mins ? Number(mins[1]) : 0);
  }
  minutes = Math.round(minutes);
  return minutes >= 1 && minutes <= 10000 ? minutes : null;
}

const PEOPLE = String.raw`(?:pers(?:onen|oon|\.)?|p\.|porties?|people|persons?|servings?|serves|eaters|eters)`;

/** For how many people it is. A number of cookies says nothing about that. */
export function readServings(value: unknown): { servings: number | null; yields: string } {
  const texts = asList(value)
    .map((row) => oneLine(isNode(row) ? (row.value ?? row.name) : row))
    .filter(Boolean);
  const valid = (count: number) => (Number.isInteger(count) && count >= 1 && count <= 100 ? count : null);
  for (const text of texts) {
    const found =
      new RegExp(String.raw`(\d+)(?:\s*(?:-|–|à|a|tot|to)\s*\d+)?\s*${PEOPLE}`, "i").exec(text) ??
      new RegExp(String.raw`^(?:voor|serves|servings|porties|personen|aantal personen)\s*:?\s*(\d+)$`, "i").exec(text);
    if (found && valid(Number(found[1]))) {
      return { servings: Number(found[1]), yields: "" };
    }
  }
  // Only a number next to "24 koekjes" is that number of cookies.
  const other = texts.find((text) => /\p{L}/u.test(text));
  const bare = texts.map((text) => /^(\d+)(?:\s*(?:-|–)\s*\d+)?$/.exec(text)?.[1]).find(Boolean);
  return other || !bare
    ? { servings: null, yields: (other ?? "").slice(0, 80) }
    : { servings: valid(Number(bare)), yields: "" };
}

const KIND_WORDS: [Kind, RegExp][] = [
  ["breakfast", /\b(?:ontbijt|breakfast|brunch)/i],
  ["lunch", /\b(?:lunch|brunch)/i],
  ["dinner", /\b(?:hoofdgerecht|diner|avondeten|dinner|main (?:course|dish)|supper)/i],
  ["dessert", /\b(?:dessert|nagerecht|toetje)/i],
];

function readKinds(node: Node): Kind[] {
  const texts = [node.recipeCategory, node.keywords].map((value) =>
    asList(value)
      .flatMap((row) => oneLine(row).split(","))
      .map((row) => row.trim()),
  );
  for (const words of texts) {
    // "Pasta met saus" is not a sauce.
    if (words.some((word) => /^(?:saus|sauzen|sauces?|dressings?|dips?)$/i.test(word))) {
      return ["sauce"];
    }
    const kinds = KIND_WORDS.filter(([, word]) => words.some((text) => word.test(text)));
    if (kinds.length > 0) {
      return kinds.map(([kind]) => kind);
    }
  }
  return ["dinner"];
}

function toRecipe(node: Node): WebRecipe {
  const time = (name: string) => readMinutes(node[name]);
  return {
    name: oneLine(asList(node.name)[0] ?? asList(node.headline)[0]).slice(0, 200),
    ...readServings(node.recipeYield ?? node.yield),
    minutes:
      time("totalTime") ??
      ((time("prepTime") ?? 0) + (time("cookTime") ?? time("performTime") ?? 0) || null),
    ingredients: ingredientTexts(node),
    steps: cleanSteps(stepTexts(node.recipeInstructions)),
    kinds: readKinds(node),
  };
}

const INGREDIENTS =
  /^(?:de |the )?(?:ingredi[eë]nten(?:lijst)?|ingredients|benodigdheden|boodschappen(?:lijst)?|(?:dit|wat) heb je (?:allemaal )?nodig|wat je nodig hebt|what you need)(?:\s*(?:\(.*\)|\?|:.{0,60}|voor\b.*|for\b.*|\d.*))?$/i;
const METHOD =
  /^(?:de |the )?(?:bereiding(?:swijze)?|voorbereiding|werkwijze|instructies|(?:zo|hoe) (?:maak|bereid) je\b.*|aan de slag|(?:dit )?ga je doen|stappen(?:plan)?|recept stappen|instructions|directions|method|preparation|steps|how to make\b.*)(?:\s*(?:\?|:.{0,60}|voor\b.*|for\b.*))?$/i;
const END =
  /^(?:(?:\p{L}+ )?tips?\b.{0,40}|reacties\b.*|\d+ reacties.*|reageer.*|laat een reactie.*|geef een reactie.*|voedingswaarden?\b.*|waarderingen?\b.*|beoordel.*|deel (?:dit|op|via)\b.*|delen|lees ook\b.*|bekijk ook\b.*|meer recepten\b.*|ook lekker\b.*|(?:vergelijkbare|gerelateerde|andere) recepten\b.*|comments?|leave a (?:comment|reply)|nutrition\b.*|notes?|notities|related\b.*|you (?:may|might) also\b.*|nieuwsbrief.*|print(?: recept)?|bewaar(?: recept)?|save|share|advertentie|sla (?:dit )?recept op|sla op\b.*|(?:kies|bestel) producten|ingredi[eë]nten kopi[eë]ren|merknamen in\b.*|dit recept komt\b.*|veelgestelde vragen|whatsapp|facebook)$/iu;
const HAS_AMOUNT = /^(?:[-•*–▢□]\s*)?(?:ca\.?|circa|ongeveer)?\s*(?:\d|[⅛¼⅓½⅔¾])|^(?:snuf|scheut|handvol|handje|mespunt)/i;
const NUMBER_ALONE = /^[\d\s.,/⁄⅛¼⅓½⅔¾–-]+$/;
const MEASURE_ALONE = /^[\d\s.,/⁄⅛¼⅓½⅔¾–-]+\s*(\p{L}{1,12})\.?$/u;
/** After these there always is something else: "1 grote", "3 cm". */
const INCOMPLETE = /^(?:(?:middel)?grote|kleine|flinke|verse|halve|cm|stronkjes?|kneepjes?|repen|kropp?(?:en|jes?)?|porties?)$/i;
const PEOPLE_ALONE = new RegExp(`^(?:voor )?(?:\\d+ ?)?${PEOPLE}$`, "i");
const BUTTON = /^(?:(?:minder|meer) porties|voor|aantal personen|\d+x|[-+–]|eenheden|metrisch|print|kopi[eë]ren)$/i;

/** Put amounts with what they are of: these can be in columns, one below the other. */
function joinAmounts(rows: string[]): string[] {
  const lines: string[] = [];
  let measure = "";
  for (const row of rows.map((text) => text.replace(/^[▢□☐✓]\s*/, ""))) {
    if (row.length > 200) {
      // An article starts here.
      break;
    }
    if (PEOPLE_ALONE.test(row)) {
      measure = "";
      continue;
    }
    if (BUTTON.test(row)) {
      continue;
    }
    if (lines.length > 0 && !measure && /^\(.*\)$/.test(row)) {
      lines.push(`${lines.pop()} ${row.replace(/\(\s+/, "(").replace(/\s+\)/, ")")}`);
      continue;
    }
    const unit = MEASURE_ALONE.exec(row)?.[1];
    if (NUMBER_ALONE.test(row) || (unit && (isUnit(unit) || INCOMPLETE.test(unit)))) {
      measure = row;
    } else if (measure && (isUnit(row) || INCOMPLETE.test(row))) {
      measure = `${measure} ${row}`;
    } else if (measure || !(isUnit(row) || /^extra nodig:?$/i.test(row))) {
      lines.push(measure && !/^\d/.test(row) ? `${measure} ${row}` : row);
      measure = "";
    }
  }
  return lines;
}

/** Read a recipe from text, by its headings. */
export function readText(text: string): WebRecipe | null {
  const lines = clean(text.replace(/\t/g, " ")).split("\n");
  const isHeading = (line: string) => INGREDIENTS.test(line) || METHOD.test(line) || END.test(line);
  const until = (start: number) => {
    const length = lines.slice(start).findIndex(isHeading);
    return lines.slice(start, length < 0 ? undefined : start + length);
  };
  const sections = (heading: RegExp) =>
    lines.flatMap((line, index) => (heading.test(line) ? [{ index, rows: until(index + 1) }] : []));
  const best = <T>(rows: T[], score: (row: T) => number) =>
    rows.reduce<T | undefined>((a, b) => (score(b) > (a ? score(a) : 0) ? b : a), undefined);

  // A heading can also be a tab at the top, without anything below it.
  const found = best(sections(INGREDIENTS), ({ rows }) => joinAmounts(rows).filter((row) => HAS_AMOUNT.test(row)).length);
  if (!found) {
    return null;
  }
  const ingredients = joinAmounts(found.rows);
  // Without this, an article below the recipe becomes part of it.
  if (ingredients.length > 100) {
    return null;
  }
  const length = (rows: string[]) => rows.join("").length;
  const after = sections(METHOD).filter(({ index }) => index > found.index);
  const method = best(after, ({ rows }) => length(rows)) ?? best(sections(METHOD), ({ rows }) => length(rows));
  const near = lines.slice(Math.max(0, found.index - 40), found.index + 4).join("\n");
  // Just below the heading, or else the last one before it.
  // It has to be a line by itself: an article can be about any number of people.
  const count = new RegExp(
    String.raw`^(?:(?:recept )?voor:?\s)?(?!1\s*portie)(\d+)(?:\s*(?:-|–|à|tot)\s*\d+)?\s*${PEOPLE}$`,
    "gim",
  );
  const below = lines.slice(found.index, found.index + 7).join("\n");
  const people = [...below.matchAll(count)][0] ?? [...near.matchAll(count)].at(-1);
  const time = /(?:\d+\s*(?:uur|uren)(?:\s*(?:en\s*)?\d+\s*min)?|\d+\s*min)/i.exec(near);
  const servings = Number(people?.[1]);
  return {
    name: "",
    servings: servings >= 1 && servings <= 100 ? servings : null,
    yields: "",
    minutes: time ? readMinutes(time[0]) : null,
    ingredients,
    steps: cleanSteps(method?.rows ?? []),
    kinds: ["dinner"],
    guessed: true,
  };
}

/** Split an amount from the rest, which is then the same for the same ingredient. */
function splitAmount(text: string): { amount: number | null; rest: string } {
  const [, number = "", rest = ""] = /^([\d\s.,/⁄⅛¼⅓½⅔¾–-]*)(.*)$/.exec(text.replace(/⁄/g, "/")) ?? [];
  return { amount: parseAmount(number), rest: rest.toLowerCase().replace(/[^\p{L}\d]/gu, "") };
}

/**
 * The data for search engines can have other amounts than the page itself: 24kitchen.nl
 * makes 1 el of ½ el. What people see is then right.
 */
export function useVisible(ingredients: string[], visible: string[]): string[] {
  return ingredients.flatMap((text) => {
    const { amount, rest } = splitAmount(text);
    const seen = visible.filter((row) => rest && splitAmount(row).rest === rest);
    const amounts = seen.map((row) => splitAmount(row).amount);
    const same = (value: number | null) => value === amount || (value !== null && amount !== null && Math.abs(value - amount) < 0.01);
    const total = amounts.reduce<number>((sum, value) => sum + (value ?? 0), 0);
    // It can be there once in the data with the amounts for two parts added up.
    return seen.length === 0 || amounts.some(same) || same(total) ? [text] : [...new Set(seen)];
  });
}

const size = (recipe: WebRecipe) => recipe.ingredients.length + recipe.steps.length;

/** Returns the recipe of the page, or null if we cannot find one with ingredients. */
export function readPage(html: string): WebRecipe | null {
  const page = parseHtml(html);
  const heading = oneLine([...page.querySelectorAll("h1")].map(textOf).find(Boolean) ?? "");
  const title = oneLine(
    page.querySelector('meta[property="og:title"]')?.getAttribute("content") ?? page.title,
  );
  const isTitle = ({ name }: WebRecipe) => {
    const text = name.toLowerCase();
    return text !== "" && [heading, title].some((other) => other.toLowerCase().includes(text));
  };
  const described = [fromJson(page), fromAttributes(page)]
    .map((nodes) =>
      nodes
        .map(toRecipe)
        .filter(({ ingredients }) => ingredients.length > 0)
        // There can be other recipes on the page too.
        .sort((a, b) => Number(isTitle(b)) - Number(isTitle(a)) || size(b) - size(a)),
    )
    .map((recipes) => recipes[0]);
  const recipe = described.find(Boolean);
  const byHeadings = readText(textOf(page.body));
  const main = recipe ?? byHeadings;
  if (!main) {
    return null;
  }
  const steps = [main, ...described, byHeadings].find((other) => other?.steps.length)?.steps ?? [];
  return {
    ...main,
    ingredients: recipe && byHeadings ? useVisible(recipe.ingredients, byHeadings.ingredients) : main.ingredients,
    name: main.name || (heading || title).slice(0, 200),
    steps,
    minutes: main.minutes ?? described[1]?.minutes ?? null,
  };
}

/** Decode a page the way a browser does. */
export function decodePage(body: string, contentType: string): string {
  const bytes = Uint8Array.from(atob(body), (char) => char.charCodeAt(0));
  const start = new TextDecoder("latin1").decode(bytes.subarray(0, 2048));
  const charset =
    /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1] ??
    /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(start)?.[1] ??
    "utf-8";
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    // A name that does not exist.
    return new TextDecoder().decode(bytes);
  }
}

/** Find the address in what someone pasted, which can have text around it. */
export function findUrl(text: string): string | null {
  const typed = text.trim();
  const found =
    /https?:\/\/[^\s<>"]+/i.exec(typed)?.[0].replace(/[).,;!?]+$/, "") ??
    (/^[\p{L}\d-]+(?:\.[\p{L}\d-]+)+(?:\/\S*)?$/u.test(typed) ? `https://${typed}` : null);
  if (!found) {
    return null;
  }
  try {
    const url = new URL(found);
    url.protocol = "https:";
    url.hash = "";
    // These are about the person who shared it.
    for (const name of [...url.searchParams.keys()]) {
      if (/^(?:utm_\w+|fbclid|gclid|igshid|mc_cid|mc_eid)$/i.test(name)) {
        url.searchParams.delete(name);
      }
    }
    return url.hostname.includes(".") ? url.href : null;
  } catch {
    return null;
  }
}

/** Find the name of a recipe in text that someone copied: the address has it too. */
export function nameFrom(text: string, url: string): string {
  const slug = (words: string) =>
    words.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  let path = new URL(url).pathname;
  try {
    path = decodeURI(path);
  } catch {
    // Not every % in an address means something.
  }
  const parts = `-${slug(path)}-`;
  return clean(text)
    .split("\n")
    .filter((line) => line.length <= 200 && slug(line).length >= 4 && parts.includes(`-${slug(line)}-`))
    .reduce((longest, line) => (line.length > longest.length ? line : longest), "");
}

/** The name of a site, such as leukerecepten.nl. */
export const siteOf = (url: string) => new URL(url).hostname.replace(/^www\./, "");

/** Whether two sources are the same page. */
export function samePage(a: string, b: string): boolean {
  const key = (source: string) => {
    const url = findUrl(source);
    return url && url.replace(/^https:\/\/(?:www\.)?/, "").replace(/\/$/, "");
  };
  return key(a) !== null && key(a) === key(b);
}
