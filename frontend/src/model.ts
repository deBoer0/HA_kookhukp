export interface Item {
  id: string;
  name: string;
  quantity: string;
  added_by: string | null;
  added_at: number;
  checked: boolean;
  checked_by: string | null;
  removed: boolean;
  /** Goes up with every change on the server. 0 means: only on this phone. */
  rev: number;
}

export type Change =
  | { type: "add"; id: string; name: string; quantity: string }
  | { type: "edit"; id: string; name?: string; quantity?: string }
  | { type: "check"; id: string; checked: boolean }
  | { type: "remove"; ids: string[] }
  | { type: "restore"; ids: string[] };

/** A change with a unique number, so that sending it twice does no harm. */
export type Op = Change & { op_id: string };

export type Items = ReadonlyMap<string, Item>;

/** crypto.randomUUID does not exist on http://, where the panel also runs. */
export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Take over changes from the server, unless we already know something newer. */
export function mergeItems(items: Items, changed: Item[]): Items {
  const merged = new Map(items);
  for (const item of changed) {
    const known = merged.get(item.id);
    if (!known || known.rev <= item.rev) {
      merged.set(item.id, item);
    }
  }
  return merged;
}

/** Show changes that the server has not confirmed yet. */
export function applyOps(items: Items, ops: Op[]): Items {
  const result = new Map(items);
  const update = (id: string, values: Partial<Item>) => {
    const item = result.get(id);
    if (item) {
      result.set(id, { ...item, ...values });
    }
  };
  for (const op of ops) {
    switch (op.type) {
      case "add":
        if (!result.has(op.id)) {
          result.set(op.id, {
            id: op.id,
            name: op.name,
            quantity: op.quantity,
            added_by: null,
            added_at: Date.now() / 1000,
            checked: false,
            checked_by: null,
            removed: false,
            rev: 0,
          });
        }
        break;
      case "edit":
        update(op.id, {
          ...(op.name !== undefined && { name: op.name }),
          ...(op.quantity !== undefined && { quantity: op.quantity }),
        });
        break;
      case "check":
        update(op.id, { checked: op.checked, checked_by: null });
        break;
      case "remove":
        op.ids.forEach((id) => update(id, { removed: true }));
        break;
      case "restore":
        op.ids.forEach((id) => update(id, { removed: false }));
        break;
    }
  }
  return result;
}

export const sameName = (a: string, b: string) =>
  a.trim().toLocaleLowerCase("nl") === b.trim().toLocaleLowerCase("nl");
