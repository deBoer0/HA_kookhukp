// @vitest-environment jsdom
import { expect, test } from "vitest";
import { decodePage, findUrl, nameFrom, readMinutes, readPage, readServings, readText, samePage, useVisible } from "./webpage";

const json = (data: unknown, body = "") =>
  `<html><head><title>Site</title><script type="application/ld+json">${
    typeof data === "string" ? data : JSON.stringify(data)
  }</script></head><body>${body}</body></html>`;

const SOUP = {
  "@context": "https://schema.org",
  "@type": "Recipe",
  name: "Uiensoep",
  recipeYield: "4 personen",
  totalTime: "PT45M",
  recipeIngredient: ["6 uien", "1 l bouillon"],
  recipeInstructions: [
    { "@type": "HowToStep", text: "Snijd de uien." },
    { "@type": "HowToStep", text: "Kook de soep." },
  ],
};
const READ = {
  name: "Uiensoep",
  servings: 4,
  yields: "",
  minutes: 45,
  ingredients: ["6 uien", "1 l bouillon"],
  steps: ["Snijd de uien.", "Kook de soep."],
  kinds: ["dinner"],
};

test.each<[string, unknown]>([
  ["as it should be", SOUP],
  ["in a list", [{ "@type": "WebSite" }, SOUP]],
  ["in a graph, with more than one type", { "@graph": [{ "@type": "WebPage" }, { ...SOUP, "@type": ["Recipe", "NewsArticle"] }] }],
  ["in a page", { "@type": "WebPage", mainEntity: SOUP }],
  ["with the whole address as type", { ...SOUP, "@type": "http://schema.org/Recipe" }],
  ["with steps somewhere else", { "@graph": [{ ...SOUP, recipeInstructions: [{ "@id": "#1" }, { "@id": "#2" }] }, { "@id": "#1", "@type": "HowToStep", text: "Snijd de uien." }, { "@id": "#2", "@type": "HowToStep", text: "Kook de soep." }] }],
  ["with numbered steps in one text", { ...SOUP, recipeInstructions: "1. Snijd de uien. 2. Kook de soep." }],
  ["with lines in one text", { ...SOUP, recipeInstructions: "Stap 1\nSnijd de uien.\nStap 2: Kook de soep.", recipeIngredient: "6 uien\n1 l bouillon" }],
  ["with HTML in the steps", { ...SOUP, recipeInstructions: "<ol><li>Snijd de <b>uien</b>.</li><li>Kook&nbsp;de soep.</li></ol>" }],
  ["with HTML that is escaped twice", { ...SOUP, recipeInstructions: "&lt;p&gt;Snijd de uien.&lt;/p&gt;&lt;p&gt;Kook de soep.&lt;/p&gt;" }],
  ["with a list of steps in an object", { ...SOUP, recipeInstructions: { "@type": "ItemList", itemListElement: [{ "@type": "ListItem", item: { "@type": "HowToStep", text: "Snijd de uien." } }, "Kook de soep."] } }],
  ["with names that say nothing", { ...SOUP, recipeInstructions: [{ "@type": "HowToStep", name: "Stap 1", text: "Snijd de uien." }, { "@type": "HowToStep", name: "Kook de", text: "Kook de soep." }] }],
  ["with ingredients as an object", { ...SOUP, recipeIngredient: { "0": "6 uien", "1": "1 l bouillon" } }],
  ["with the parts of ingredients", { ...SOUP, recipeIngredient: [{ "@type": "PropertyValue", value: 6, name: "uien" }, { value: { value: "1", unitText: "l" }, name: "bouillon" }] }],
  ["with the old name for ingredients", { ...SOUP, recipeIngredient: undefined, ingredients: ["6 uien", "1 l bouillon"] }],
  ["with two kinds of time", { ...SOUP, totalTime: undefined, prepTime: "PT15M", cookTime: "PT0H30M" }],
])("reads a recipe %s", (_, data) => expect(readPage(json(data))).toEqual(READ));

test("reads data with mistakes in it", () => {
  const broken = JSON.stringify({ ...SOUP, description: "Lekker#warm" }).replace("#", "\n").replace(/\}$/, ",}");
  expect(readPage(json(`<!--${broken}-->`))).toEqual(READ);
  expect(readPage(json("{ oeps").replace("<body>", `<body><script type="application/ld+json">${JSON.stringify(SOUP)}</script>`))).toEqual(READ);
});

test("takes the recipe that the page is about", () => {
  const other = { ...SOUP, name: "Tomatensoep", recipeIngredient: ["1", "2", "3 tomaten"] };
  expect(readPage(json([other, SOUP], "<h1>Uiensoep van oma</h1>"))?.name).toBe("Uiensoep");
});

test("names the part of the recipe that steps are about", () => {
  const recipeInstructions = [
    { "@type": "HowToSection", name: "Saus", itemListElement: [{ "@type": "HowToStep", text: "Roer." }, { "@type": "HowToStep", text: "Proef." }] },
  ];
  expect(readPage(json({ ...SOUP, recipeInstructions }))?.steps).toEqual(["Saus: Roer.", "Proef."]);
});

test("leaves out a name of all steps together", () => {
  const recipeInstructions = [{ "@type": "HowToSection", name: "Bereiding", itemListElement: [{ "@type": "HowToStep", text: "Snijd de uien." }, { "@type": "HowToStep", text: "Kook de soep." }] }];
  expect(readPage(json({ ...SOUP, recipeInstructions }))).toEqual(READ);
  const text = "Bereidingsstappen: Stap 1: Snijd de uien. Stap 2: Kook de soep.";
  expect(readPage(json({ ...SOUP, recipeInstructions: text }))).toEqual(READ);
});

test("reads a recipe from the attributes of the page", () => {
  const page = `<h1>Site</h1><div itemscope itemtype="http://schema.org/Recipe">
    <h2 itemprop="name">Uiensoep</h2><span itemprop="recipeYield">4 personen</span>
    <time itemprop="totalTime" datetime="PT45M">drie kwartier</time>
    <ul><li itemprop="recipeIngredient"><b>6</b> <i>uien</i></li><li itemprop="ingredients">1 l bouillon</li></ul>
    <div itemprop="recipeInstructions"><p>Snijd de uien.</p><p>Kook de soep.</p></div></div>`;
  expect(readPage(page)).toEqual(READ);
});

const VISIBLE = `<nav><a>Recepten</a><ul><li>Ingrediënten</li><li>Bereiding</li></ul></nav>
  <h1>Uiensoep</h1><p>4 personen</p><p>45 min</p>
  <h2>Ingrediënten</h2><table><tr><td>6</td><td>uien</td></tr><tr><td>1 l</td><td>bouillon</td></tr></table>
  <h2>Bereidingswijze</h2><ol><li>Snijd de uien.</li><li>Kook de soep.</li></ol>
  <h3>Tips</h3><p>Lekker met brood.</p><h3>Reacties (3)</h3><p>Heerlijk!</p>`;

test("reads a recipe by its headings", () => {
  expect(readPage(VISIBLE)).toEqual({ ...READ, guessed: true });
});

test("takes steps from the page if they are not in the data", () => {
  expect(readPage(json({ ...SOUP, recipeInstructions: undefined }, VISIBLE))).toEqual(READ);
});

test("reads text that someone copied", () => {
  const text = "Menu\nUiensoep\n4 personen\nIngrediënten\n6\tuien\n2 tenen knoflook\nzout\n\nBereiding\n1. Snijd de uien.\n2. Kook de soep.\nVoedingswaarden\n200 kcal";
  expect(readText(text)).toMatchObject({
    servings: 4,
    ingredients: ["6 uien", "2 tenen knoflook", "zout"],
    steps: ["Snijd de uien.", "Kook de soep."],
  });
});

test("reads text in which every part has its own line", () => {
  // Like 24kitchen.nl and leukerecepten.nl.
  const text = "Ingrediënten: Soep\nMinder porties\nVoor\n4\npersonen\nMeer porties\n500\ngr\nspliterwten\n1\nprei\n1/2\nel\nolie\nzout\nMerknamen in de lijst zijn reclame\nWhatsapp\nBereidingswijze voor soep\nKook alles.\nSla recept op\nDeel dit recept:";
  expect(readText(text)).toMatchObject({
    servings: 4,
    ingredients: ["500 gr spliterwten", "1 prei", "1/2 el olie", "zout"],
    steps: ["Kook alles."],
  });
});

test("does not make a recipe of something else", () => {
  expect(readPage("<h1>Nieuws</h1><p>Vandaag regent het.</p>")).toBeNull();
  expect(readPage(json({ "@type": "Recipe", name: "Leeg" }))).toBeNull();
  expect(readPage(json({ "@type": "RecipeCollection", name: "Soep" }))).toBeNull();
  expect(readPage("")).toBeNull();
  expect(readText("Ingrediënten\n\nBereiding")).toBeNull();
});

test.each([
  ["PT1H30M", 90],
  ["P0DT0H45M", 45],
  ["P0Y0M0DT0H35M0.000S", 35],
  ["PT90M", 90],
  ["PT1800S", 30],
  ["P1DT2H", 1560],
  ["PT0M", null],
  ["1 uur en 15 minuten", 75],
  ["1½ uur", 90],
  ["30 min", 30],
  ["25", 25],
  ["", null],
  ["een tijdje", null],
])("reads the time %s", (text, minutes) => expect(readMinutes(text)).toBe(minutes));

test.each<[unknown, number | null, string]>([
  ["4 personen", 4, ""],
  ["4", 4, ""],
  [4, 4, ""],
  [["4", "4 servings"], 4, ""],
  ["4-6 personen", 4, ""],
  ["Voor 2 personen", 2, ""],
  ["Serves 4", 4, ""],
  ["1 taart", null, "1 taart"],
  [["24", "24 koekjes"], null, "24 koekjes"],
  [undefined, null, ""],
  ["0", null, ""],
])("reads the servings %s", (value, servings, yields) =>
  expect(readServings(value)).toEqual({ servings, yields }),
);

test("knows what a recipe is for", () => {
  const kinds = (recipeCategory: unknown, keywords = "") => readPage(json({ ...SOUP, recipeCategory, keywords }))?.kinds;
  expect(kinds("Lunch, Hoofdgerecht")).toEqual(["lunch", "dinner"]);
  expect(kinds(["Nagerecht"])).toEqual(["dessert"]);
  expect(kinds("Saus")).toEqual(["sauce"]);
  expect(kinds("Italiaans", "pasta, ontbijt")).toEqual(["breakfast"]);
});

test.each([
  ["https://www.leukerecepten.nl/recepten/soep/?utm_source=app#stap-2", "https://www.leukerecepten.nl/recepten/soep/"],
  ["Kijk dit eens: http://ah.nl/r/1.", "https://ah.nl/r/1"],
  ["ah.nl/allerhande/recept/1", "https://ah.nl/allerhande/recept/1"],
  ["uiensoep", null],
  ["ftp://site.nl/", null],
  ["http://homeassistant/", null],
])("finds the address in %s", (text, url) => expect(findUrl(text)).toBe(url));

test("finds the name in copied text", () => {
  const url = "https://www.ah.nl/allerhande/recept/R-R1/pasta-met-crème-fraîche";
  expect(nameFrom("Recepten\nPasta\nPasta met crème fraîche\n4 personen", url)).toBe("Pasta met crème fraîche");
  expect(nameFrom("Menu\nLekker eten", url)).toBe("");
});

test("knows when it is the same page", () => {
  expect(samePage("https://www.ah.nl/r/1/", "http://ah.nl/r/1?utm_medium=x")).toBe(true);
  expect(samePage("https://ah.nl/r/1", "https://ah.nl/r/2")).toBe(false);
  expect(samePage("Oma", "Oma")).toBe(false);
});

test("decodes a page in the characters it was written in", () => {
  const latin = btoa('<meta charset="iso-8859-1">cr\u00e8me');
  expect(decodePage(latin, "text/html")).toContain("crème");
  const utf8 = btoa(String.fromCharCode(...new TextEncoder().encode("crème")));
  expect(decodePage(utf8, "text/html; charset=UTF-8")).toBe("crème");
  expect(decodePage(utf8, "text/html; charset=onzin")).toBe("crème");
});

test("goes by what people see if the data has other amounts", () => {
  const visible = ["1/2 el cognac", "2-3 tl baharat", "80 g honing", "50 g honing", "1 ui", "4 eieren"];
  const data = ["1 el cognac", "2 tl baharat", "130 g honing", "1.0 ui", "2 tomaten", "zout"];
  expect(useVisible(data, visible)).toEqual(["1/2 el cognac", "2-3 tl baharat", "130 g honing", "1.0 ui", "2 tomaten", "zout"]);
  expect(readPage(json({ ...SOUP, recipeIngredient: ["5 uien", "1 l bouillon"] }, VISIBLE))?.ingredients).toEqual(["6 uien", "1 l bouillon"]);
});
