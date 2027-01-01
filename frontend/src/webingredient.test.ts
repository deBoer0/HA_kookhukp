import { expect, test } from "vitest";
import type { Product } from "./model";
import { isPlural, toWebLines } from "./webingredient";

const product = (name: string, aliases: string[] = []) => ({ id: name, name, aliases, units: [], unit: "stuks" }) as unknown as Product;
const KNOWN = ["Ui", "Rode ui", "Tomaat", "Paprika", "Olijfolie", "Geraspte kaas", "Kaas", "Ei", "Kipfilet", "Witte bonen"].map((name) => product(name));
KNOWN.push(product("Creme fraiche"), product("Knoflook"));

const read = (...texts: string[]) =>
  toWebLines(texts, KNOWN).map(({ amount, unit, name, note, optional, check }) =>
    [amount, unit, name, note, ...(optional ? ["optional"] : []), ...(check ? ["check"] : [])].join("|"),
  );

test.each([
  ["400 g kipfilet", "400|g|Kipfilet|"],
  ["400g kipfilet, in blokjes", "400|g|Kipfilet|in blokjes"],
  ["2 grote uien, gesnipperd", "2|stuks|Ui|grote, gesnipperd"],
  ["1 (rode) ui", "1|stuks|Rode ui|"],
  ["1 rode ui in dunne ringen", "1|stuks|Rode ui|in dunne ringen"],
  ["3 rijpe tomaten", "3|stuks|Tomaat|rijpe"],
  ["2 paprika's", "2|stuks|Paprika|"],
  ["4 eieren", "4|stuks|Ei|"],
  ["100 g geraspte kaas", "100|g|Geraspte kaas|"],
  ["100 g crème fraîche", "100|g|Creme fraiche|"],
  ["2 el (olijf)olie", "2|el|Olijfolie|"],
  ["2 eetlepels olijfolie om in te bakken", "2|el|Olijfolie|om in te bakken"],
  ["2 el olijfolie of boter", "2|el|Olijfolie|of boter"],
  ["1⁄2 ui", "0,5|stuks|Ui|"],
  ["1 ½ el olijfolie", "1,5|el|Olijfolie|"],
  ["halve ui", "0,5|stuks|Ui|"],
  ["een ui", "1|stuks|Ui|"],
  ["2 x 400 g witte bonen", "800|g|Witte bonen|"],
  ["2x paprika", "2|stuks|Paprika|"],
  ["ca. 250 ml melk", "250|ml|melk|"],
  ["2-3 grote teentjes knoflook, geperst", "3|teen|Knoflook|2 tot 3, geperst, grote"],
  ["1 blik (400 g) witte bonen", "1|blik|Witte bonen|400 g"],
  ["1 blik tomatenblokjes (400 g)", "1|blik|tomatenblokjes|400 g"],
  ["1 krop sla", "1|stuks|sla|"],
  ["2 stengels bleekselderij", "2|stengel|bleekselderij|"],
  ["peper, naar smaak", "||peper|naar smaak"],
  ["eventueel 1 el olijfolie", "1|el|Olijfolie||optional"],
  ["verse koriander (optioneel)", "||verse koriander||optional"],
  ["160 g tonijn in olie", "160|g|tonijn in olie|"],
  ["1 tbsp olive oil", "1|el|olive oil|"],
  ["1/2 cup flour", "120|ml|flour|"],
  ["2 cloves garlic", "2|teen|garlic|"],
])("reads %s", (text, line) => expect(read(text)).toEqual([line]));

test("splits salt and pepper", () => {
  expect(read("zout en peper")).toEqual(["||zout|", "||peper|"]);
  expect(read("peper en zout naar smaak")).toEqual(["||peper|naar smaak", "||zout|naar smaak"]);
});

test("keeps what a part of the ingredients is for", () => {
  expect(read("1 ui", "Voor de saus:", "2 el olijfolie", "Topping:", "1 tomaat")).toEqual([
    "1|stuks|Ui|",
    "2|el|Olijfolie|voor de saus",
    "1|stuks|Tomaat|voor topping",
  ]);
});

test("asks to look at what it does not understand", () => {
  expect(read("restje rijst van 2 dagen oud")).toEqual(["||restje rijst van 2 dagen oud||check"]);
  expect(read("1 rode of gele paprika")).toEqual(["1|stuks|rode of gele paprika||check"]);
  expect(read("500")).toEqual([]);
  expect(toWebLines(["2 uien"], KNOWN)[0]).toMatchObject({ original: "2 uien" });
});

test("does not choose between two products", () => {
  const both = [product("Boon", ["Bonen wit"]), product("Bonen groen"), product("Tomaat"), product("Tomaten", [])];
  expect(toWebLines(["1 tomaten"], both)[0]!.name).toBe("Tomaten");
  expect(read("200 g spekkoek", "1 kaasje")).toEqual(["200|g|spekkoek|", "1|stuks|kaasje|"]);
});

test.each([
  ["ui", "uien", true],
  ["tomaat", "tomaten", true],
  ["boon", "bonen", true],
  ["kip", "kippen", true],
  ["druif", "druiven", true],
  ["citroen", "citroenen", true],
  ["wortel", "wortels", true],
  ["avocado", "avocado’s", true],
  ["rode ui", "rode uien", true],
  ["rode ui", "witte uien", false],
  ["ui", "ei", false],
  ["kaas", "kas", false],
  ["bloem", "bloemkool", false],
])("knows if %s and %s are the same", (a, b, same) => {
  expect(isPlural(a, b)).toBe(same);
  expect(isPlural(b, a)).toBe(same);
});
