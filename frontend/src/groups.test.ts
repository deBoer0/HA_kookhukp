import { expect, test } from "vitest";
import { applyShopOps, groupByShop } from "./groups";
import { type Item, leftoverProduct, type Product, type Shop } from "./model";

const shop = (id: string, position: number): Shop => ({
  id,
  name: id,
  position,
  removed: false,
  rev: 1,
});
const product = (id: string, shop_id: string | null): Product => ({
  ...leftoverProduct(id),
  id,
  shop_id,
});
const item = (id: string, values: Partial<Item> = {}): Item => ({
  id,
  name: id,
  quantity: "",
  product_id: null,
  count: null,
  size: null,
  added_by: null,
  added_at: 0,
  checked: false,
  checked_by: null,
  removed: false,
  rev: 1,
  ...values,
});

const SHOPS = [shop("slager", 0), shop("kaasboer", 1)];
const divided = (items: Item[], products: Product[], shops = SHOPS) =>
  groupByShop(items, products, shops).map((group) => [
    group.shop?.id ?? null,
    group.items.map((row) => row.id),
  ]);

test("an item goes with its product, and otherwise has its own shop", () => {
  const items = [
    item("a", { product_id: "kaas" }),
    item("b", { name: "Kaas" }),
    item("c", { shop_id: "slager" }),
    item("d"),
  ];
  expect(divided(items, [product("kaas", "kaasboer")])).toEqual([
    [null, ["d"]],
    ["slager", ["c"]],
    ["kaasboer", ["a", "b"]],
  ]);
});

test("nothing disappears from the list with a shop that was removed", () => {
  const items = [item("a", { product_id: "kaas" }), item("b", { shop_id: "kaasboer" })];
  expect(divided(items, [product("kaas", "kaasboer")], [shop("slager", 0)])).toEqual([
    [null, ["a", "b"]],
    ["slager", []],
  ]);
});

test("the last unsent choice counts, also if that is no shop", () => {
  const products = [product("kaas", null), product("ham", "slager")];
  const chosen = applyShopOps(products, [
    { op_id: "1", type: "shop", id: "a", product_id: "kaas", shop_id: "slager" },
    { op_id: "2", type: "shop", id: "a", product_id: "kaas", shop_id: "kaasboer" },
    { op_id: "3", type: "shop", id: "b", product_id: "ham", shop_id: null },
    { op_id: "4", type: "shop", id: "c", shop_id: "slager" },
  ]);
  expect(chosen.map((row) => row.shop_id)).toEqual(["kaasboer", null]);
});
