import { findProduct, type Item, type Op, type Product, type Shop } from "./model";

export const NO_SHOP = "Nog geen winkel";

export interface ShopGroup {
  /** Null for what has no shop, or one that was removed. */
  shop: Shop | null;
  items: Item[];
}

/** The product of an item, also if it was typed before there was such a product. */
export const productOfItem = (item: Item, products: Product[]) =>
  products.find((product) => product.id === item.product_id) ?? findProduct(products, item.name);

/** Divide the items over all shops, with those without a shop first. */
export function groupByShop(items: Item[], products: Product[], shops: Shop[]): ShopGroup[] {
  const groups: ShopGroup[] = [null, ...shops].map((shop) => ({ shop, items: [] }));
  for (const item of items) {
    const shopId = (productOfItem(item, products) ?? item).shop_id;
    const group = groups.find(({ shop }) => shop && shop.id === shopId) ?? groups[0]!;
    group.items.push(item);
  }
  return groups;
}

/** Show choices that the server has not confirmed yet. */
export function applyShopOps(products: Product[], ops: Op[]): Product[] {
  const chosen = new Map<string, string | null>();
  for (const op of ops) {
    if (op.type === "shop" && op.product_id) {
      chosen.set(op.product_id, op.shop_id);
    }
  }
  return chosen.size === 0
    ? products
    : products.map((product) => {
        const shop_id = chosen.get(product.id);
        return shop_id === undefined ? product : { ...product, shop_id };
      });
}
