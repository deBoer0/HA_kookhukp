import { expect, test } from "vitest";
import { applyShopOps, groupByShop, placeInShop } from "./groups";
import { applyOps, byId, type Item, leftoverProduct, type Product, type Shop } from "./model";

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

/** Drag, and return what the shop shows then. The products stand for what was saved. */
function dragging(items: Item[], products: Product[]) {
  const at = () => groupByShop(items, products, SHOPS).find(({ shop }) => shop?.id === "slager")!;
  return {
    names: () => at().items.map((row) => row.id),
    drag: (id: string, before: string | null) => {
      const change = placeInShop(
        items.find((row) => row.id === id)!,
        "slager",
        before,
        at().items,
        products,
      );
      const ops = [{ ...change, op_id: id }];
      items = [...applyOps(byId(items), ops).values()];
      products = applyShopOps(products, ops);
      return change;
    },
    products: () => products,
  };
}

test("what is dragged goes right there, and the rest keeps its order", () => {
  const items = ["a", "b", "c", "d"].map((id) => item(id, { shop_id: "slager" }));
  // One of them is a product.
  const { names, drag } = dragging(items, [product("b", "slager")]);
  drag("d", "b");
  expect(names()).toEqual(["a", "d", "b", "c"]);
  drag("a", null);
  expect(names()).toEqual(["d", "b", "c", "a"]);
  drag("b", "d");
  expect(names()).toEqual(["b", "d", "c", "a"]);
  // All have a place now, so the others do not change.
  expect(drag("a", "d").others).toBeUndefined();
  expect(names()).toEqual(["b", "a", "d", "c"]);
});

test("a product that is not on the list keeps its place", () => {
  const products = ["a", "x", "b", "c"].map((id, index) => ({
    ...product(id, "slager"),
    shop_position: index,
  }));
  const { drag, products: after } = dragging([item("a"), item("b"), item("c")], products);
  drag("c", "b");
  const order = [...after()].sort((a, b) => a.shop_position! - b.shop_position!);
  expect(order.map((row) => row.id)).toEqual(["a", "c", "x", "b"]);
});

test("it can be dragged to the same place forever", () => {
  const items = ["a", "b", "c", "d"].map((id) => item(id, { shop_id: "slager" }));
  const { names, drag } = dragging(items, [product("b", "slager")]);
  drag("d", null);
  for (let i = 0; i < 100; i++) {
    drag("b", "c");
    expect(names()).toEqual(["a", "b", "c", "d"]);
    drag("c", "b");
    expect(names()).toEqual(["a", "c", "b", "d"]);
  }
});

test("in another shop it goes last, unless a place was chosen", () => {
  const products = [{ ...product("a", "slager"), shop_position: 3 }];
  const choose = (shop_id: string) =>
    applyShopOps(products, [{ op_id: "1", type: "shop", id: "i", product_id: "a", shop_id }]);
  expect(choose("slager")[0]!.shop_position).toBe(3);
  expect(choose("kaasboer")[0]!.shop_position).toBeNull();
});
