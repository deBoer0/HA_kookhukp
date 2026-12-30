import {
  findProduct,
  inShop,
  type Item,
  type Op,
  type Product,
  type Shop,
  type ShopChange,
} from "./model";

export const NO_SHOP = "Nog geen winkel";

export interface ShopGroup {
  /** Null for what has no shop, or one that was removed. */
  shop: Shop | null;
  items: Item[];
}

/** The product of an item, also if it was typed before there was such a product. */
export const productOfItem = (item: Item, products: Product[]) =>
  products.find((product) => product.id === item.product_id) ?? findProduct(products, item.name);

/** What knows where an item is bought. */
const placeOf = (item: Item, products: Product[]) => productOfItem(item, products) ?? item;

/** Divide the items over all shops, with those without a shop first. */
export function groupByShop(items: Item[], products: Product[], shops: Shop[]): ShopGroup[] {
  const groups: ShopGroup[] = [null, ...shops].map((shop) => ({ shop, items: [] }));
  const places = new Map(items.map((item) => [item, placeOf(item, products)]));
  for (const item of items) {
    const shopId = places.get(item)!.shop_id;
    const group = groups.find(({ shop }) => shop && shop.id === shopId) ?? groups[0]!;
    group.items.push(item);
  }
  const position = (item: Item) => places.get(item)!.shop_position ?? Infinity;
  for (const { shop, items: inGroup } of groups) {
    if (shop) {
      inGroup.sort((a, b) => (position(a) === position(b) ? 0 : position(a) - position(b)));
    }
  }
  return groups;
}

/**
 * Put an item in a shop, before another one or last. Most of the time only this item gets
 * another place, so that what the other phone does at the same time stays too.
 *
 * @param inThatShop What the list shows there, in that order.
 */
export function placeInShop(
  item: Item,
  shopId: string | null,
  before: string | null,
  inThatShop: Item[],
  products: Product[],
): ShopChange {
  const product_id = productOfItem(item, products)?.id;
  const change: ShopChange = { type: "shop", id: item.id, product_id, shop_id: shopId };
  if (shopId === null) {
    return { ...change, position: null };
  }

  const key = (id: string, productId?: string) => productId ?? id;
  const self = key(item.id, product_id);
  // Also what is not on the list now, because it keeps its place for the next time.
  const known = new Map<string, number>();
  for (const product of products) {
    if (product.shop_id === shopId && product.shop_position !== null) {
      known.set(product.id, product.shop_position);
    }
  }
  const shown = inThatShop
    .map((other) => {
      const product = productOfItem(other, products);
      const position = (product ?? other).shop_position ?? null;
      return { id: other.id, product_id: product?.id, key: key(other.id, product?.id), position };
    })
    .filter((other) => other.key !== self);
  for (const other of shown) {
    if (other.position !== null) {
      known.set(other.key, other.position);
    }
  }
  known.delete(self);

  const found = shown.findIndex((other) => other.id === before);
  const index = found < 0 ? shown.length : found;
  const others: NonNullable<ShopChange["others"]> = [];
  let last = Math.max(0, ...known.values());
  // What has no place yet comes after all that has one, so it needs one to stay before this.
  for (const other of shown.slice(0, index)) {
    if (other.position === null) {
      other.position = ++last;
      known.set(other.key, last);
      others.push({ id: other.id, product_id: other.product_id, position: last });
    }
  }

  const previous = shown[index - 1]?.position ?? null;
  const next = shown[index]?.position ?? null;
  const used = [...known.values()];
  let position: number;
  if (previous !== null) {
    const higher = Math.min(...used.filter((other) => other > previous));
    position = higher === Infinity ? previous + 1 : (previous + higher) / 2;
  } else if (next !== null) {
    const lower = Math.max(...used.filter((other) => other < next));
    position = lower === -Infinity ? next - 1 : (lower + next) / 2;
  } else {
    position = last + 1;
  }
  if (!used.includes(position)) {
    return { ...change, position, ...(others.length > 0 && { others }) };
  }

  // There is no number left in between, or two had the same one. Start counting again.
  const order = [...known.entries()].sort((a, b) => a[1] - b[1]).map(([id]) => id);
  const at =
    previous !== null ? order.indexOf(shown[index - 1]!.key) + 1 : order.indexOf(shown[index]!.key);
  order.splice(at, 0, self);
  return {
    ...change,
    position: at,
    others: order.flatMap((id, place) => {
      const other = shown.find((row) => row.key === id);
      return id === self
        ? []
        : [{ id: other?.id, product_id: other ? other.product_id : id, position: place }];
    }),
  };
}

/** Show choices that the server has not confirmed yet. */
export function applyShopOps(products: Product[], ops: Op[]): Product[] {
  const changes = ops.filter((op) => op.type === "shop");
  if (changes.length === 0) {
    return products;
  }
  const result = new Map(products.map((product) => [product.id, product]));
  for (const op of changes) {
    const product = op.product_id && result.get(op.product_id);
    if (product) {
      const place = inShop(op, product.shop_id, product.shop_position);
      result.set(product.id, { ...product, ...place });
    }
    for (const other of op.others ?? []) {
      const row = other.product_id && result.get(other.product_id);
      if (row && row.shop_id === op.shop_id) {
        result.set(row.id, { ...row, shop_position: other.position });
      }
    }
  }
  return [...result.values()];
}
