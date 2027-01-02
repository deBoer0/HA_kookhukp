"""What is in the house.

A lot is what was put away together: a number of packs of one size, or a loose
amount. How many packs are closed follows from what is left: 900 g in packs of
500 g is one closed pack and one open one. Like the rest of the database,
everything here blocks and runs in the executor.
"""

from __future__ import annotations

from datetime import date
import math
import sqlite3
import time
from typing import TYPE_CHECKING, Any

import voluptuous as vol

from .validation import AMOUNT, DAY, ID, IDS, NAME

if TYPE_CHECKING:
    from .database import Database

PLACES = ["pantry", "fridge", "freezer"]

SCHEMA = """
ALTER TABLE product ADD COLUMN counted INTEGER NOT NULL DEFAULT 1;
ALTER TABLE product ADD COLUMN reorder TEXT NOT NULL DEFAULT 'never';
ALTER TABLE product ADD COLUMN minimum REAL;
ALTER TABLE product ADD COLUMN thaw_hours REAL;
ALTER TABLE product ADD COLUMN last_place TEXT;
ALTER TABLE meal ADD COLUMN cooked_at REAL;
CREATE TABLE stock_lot (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL REFERENCES product (id),
    size REAL,
    amount REAL,
    opened INTEGER NOT NULL,
    place TEXT NOT NULL,
    best_before TEXT,
    thawed_on TEXT,
    added_at REAL NOT NULL,
    removed_at REAL,
    rev INTEGER NOT NULL
);
CREATE INDEX stock_lot_product ON stock_lot (product_id);
CREATE TABLE stock_change (
    lot_id TEXT NOT NULL REFERENCES stock_lot (id),
    amount REAL,
    reason TEXT NOT NULL,
    changed_by TEXT,
    changed_at REAL NOT NULL
);
"""

# From here on something can also be what we cooked ourselves or what is ready to
# eat. That is no product: it only has a name, and it is counted in servings.
LEFTOVERS_SCHEMA = """
ALTER TABLE product ADD COLUMN opened_days INTEGER;
CREATE TABLE new_stock_lot (
    id TEXT PRIMARY KEY,
    product_id TEXT REFERENCES product (id),
    name TEXT,
    size REAL,
    amount REAL,
    opened INTEGER NOT NULL,
    opened_on TEXT,
    place TEXT NOT NULL,
    best_before TEXT,
    thawed_on TEXT,
    added_at REAL NOT NULL,
    removed_at REAL,
    rev INTEGER NOT NULL
);
INSERT INTO new_stock_lot (id, product_id, size, amount, opened, place, best_before,
        thawed_on, added_at, removed_at, rev)
    SELECT id, product_id, size, amount, opened, place, best_before, thawed_on,
        added_at, removed_at, rev
    FROM stock_lot ORDER BY rowid;
DROP TABLE stock_lot;
ALTER TABLE new_stock_lot RENAME TO stock_lot;
CREATE INDEX stock_lot_product ON stock_lot (product_id);
"""

_DAY = vol.Any(None, DAY)
_DELTA = vol.All(vol.Any(int, float), vol.Range(min=-1e6, max=1e6))

# Like the changes of the shopping list, these say what the user did, so they
# can wait on a phone without a connection.
OPS: dict[str, dict[Any, Any]] = {
    "stock_add": {
        vol.Required("id"): ID,
        # Either a product, or the name of leftovers.
        vol.Required("product_id"): vol.Any(None, ID),
        vol.Optional("name", default=None): vol.Any(None, NAME),
        vol.Required("size"): vol.Any(None, AMOUNT),
        # Unknown, or not worth counting: there is some.
        vol.Required("amount"): vol.Any(None, AMOUNT),
        vol.Required("place"): vol.In(PLACES),
        vol.Optional("best_before", default=None): _DAY,
        vol.Optional("opened", default=False): bool,
        # Such as penne, for pasta.
        vol.Optional("variety", default=None): vol.Any(None, NAME),
        # The item of the shopping list that is put away.
        vol.Optional("item_id", default=None): vol.Any(None, ID),
    },
    # The amount is what is added or, below zero, what is taken.
    "stock_change": {
        vol.Required("id"): ID,
        vol.Required("amount"): _DELTA,
        vol.Optional("opened"): bool,
    },
    "stock_edit": {
        vol.Required("id"): ID,
        vol.Optional("place"): vol.In(PLACES),
        vol.Optional("best_before"): _DAY,
        vol.Optional("opened_on"): _DAY,
        vol.Optional("variety"): vol.Any(None, NAME),
    },
    # Without an amount, or with all there is, the lot itself moves.
    "stock_move": {
        vol.Required("id"): ID,
        vol.Required("new_id"): ID,
        vol.Required("amount"): vol.Any(None, AMOUNT),
        vol.Required("place"): vol.In(PLACES),
        vol.Optional("best_before", default=None): _DAY,
    },
    "stock_remove": {vol.Required("ids"): IDS},
    "stock_restore": {vol.Required("ids"): IDS},
    "cook": {
        # The meal.
        vol.Required("id"): ID,
        vol.Required("cooked"): bool,
        # Without an amount the whole lot is used up.
        vol.Required("takes"): vol.All(
            [{vol.Required("id"): ID, vol.Required("amount"): vol.Any(None, AMOUNT)}],
            vol.Length(max=500),
        ),
    },
}


class Stock:
    """The lots in the database."""

    def __init__(self, database: Database) -> None:
        """Initialize."""
        self._db = database

    def read(self) -> list[dict[str, Any]]:
        """Return everything that is in the house."""
        rows = self._db.conn.execute(
            "SELECT * FROM stock_lot WHERE removed_at IS NULL ORDER BY added_at, rowid"
        )
        return [_lot(row) for row in rows]

    def lots(self, ids: Any) -> list[dict[str, Any]]:
        """Return those of these lots that exist, also if they are used up."""
        return [lot for lot in map(self.lot, ids) if lot is not None]

    def lot(self, lot_id: str) -> dict[str, Any] | None:
        """Return one lot."""
        row = self._db.conn.execute(
            "SELECT * FROM stock_lot WHERE id = ?", (lot_id,)
        ).fetchone()
        return None if row is None else _lot(row)

    def apply(self, op: dict[str, Any], user_id: str | None) -> list[str]:
        """Apply a change and return the ids of everything that changed.

        This runs inside the transaction for the changes of a phone.
        """
        product_ids = self._products_of(op)
        low_before = {key for key in product_ids if self._is_low(key)}
        ids = self._apply(op, user_id)
        for key in product_ids:
            # Filling in an open pack for the first time counts as well.
            first = (
                op["type"] == "stock_add"
                and op["item_id"] is None
                # The first pack of several is not the last one.
                and not self._keeps_one(key)
            )
            if (first or key not in low_before or self._is_last_gone(key)) and (
                self._is_low(key)
            ):
                ids += self._put_on_list(key, user_id)
        return ids

    def _products_of(self, op: dict[str, Any]) -> list[str]:
        if op["type"] == "stock_add":
            return [op["product_id"]] if op["product_id"] else []
        lot_ids = op.get("ids") or [take["id"] for take in op.get("takes", [])]
        lots = self.lots(lot_ids or [op["id"]])
        return list(dict.fromkeys(lot["product_id"] for lot in lots if not lot["name"]))

    def _apply(self, op: dict[str, Any], user_id: str | None) -> list[str]:
        if op["type"] == "stock_add":
            return self._add(op, user_id)
        if op["type"] == "cook":
            return self._cook(op, user_id)
        if op["type"] in ("stock_remove", "stock_restore"):
            for key in op["ids"]:
                self._set_removed(
                    key, op["type"] == "stock_remove", op["type"], user_id
                )
            return list(op["ids"])
        lot = self.lot(op["id"])
        if lot is None:
            return []
        if op["type"] == "stock_change":
            self._change(lot, op["amount"], "stock_change", user_id, op.get("opened"))
        elif op["type"] == "stock_edit":
            values = {
                key: op[key]
                for key in ("place", "best_before", "opened_on", "variety")
                if key in op
            }
            if "place" in values:
                values = {**_moved(lot, values["place"]), **values}
            self._update(lot["id"], values)
        else:
            return self._move(lot, op, user_id)
        return [lot["id"]]

    def _add(self, op: dict[str, Any], user_id: str | None) -> list[str]:
        if op["product_id"] is None:
            if op["name"] is not None:
                self._insert({**op, "size": None, "thawed_on": None})
                self._log(op["id"], op["amount"], "stock_add", user_id)
            return [op["id"]]
        exists = self._db.conn.execute(
            "SELECT 1 FROM product WHERE id = ?", (op["product_id"],)
        ).fetchone()
        if exists is None:
            return []
        if op["item_id"] is not None:
            # Two phones can put away the same groceries.
            cursor = self._db.conn.execute(
                "UPDATE shopping_item SET removed_at = ?, rev = ? "
                "WHERE id = ? AND removed_at IS NULL",
                (time.time(), self._db.next_rev(), op["item_id"]),
            )
            if cursor.rowcount == 0:
                return [op["item_id"]]
        self._insert({**op, "name": None, "thawed_on": None})
        self._log(op["id"], op["amount"], "stock_add", user_id)
        self._db.conn.execute(
            "UPDATE product SET last_place = ?, rev = ? "
            "WHERE id = ? AND last_place IS NOT ?",
            (op["place"], self._db.next_rev(), op["product_id"], op["place"]),
        )
        if op["size"] is not None:
            self._db.cookbook.remember_size(op["product_id"], op["size"])
        return [op["id"], *([op["item_id"]] if op["item_id"] else [])]

    def _insert(self, lot: dict[str, Any]) -> None:
        opened = lot["opened"] or _is_partial(lot["amount"], lot["size"])
        self._db.conn.execute(
            "INSERT INTO stock_lot (id, product_id, name, size, amount, opened, "
            "opened_on, place, best_before, thawed_on, variety, added_at, rev) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
            (
                lot["id"],
                lot["product_id"],
                lot["name"],
                lot["size"],
                lot["amount"],
                opened,
                (lot.get("opened_on") or _today()) if opened else None,
                lot["place"],
                lot["best_before"],
                lot["thawed_on"],
                lot["variety"],
                time.time(),
                self._db.next_rev(),
            ),
        )

    def _change(
        self,
        lot: dict[str, Any],
        delta: float,
        reason: str,
        user_id: str | None,
        opened: bool | None = None,
    ) -> None:
        if lot["amount"] is None:
            return
        left = max(0.0, round(lot["amount"] + delta, 3))
        if opened is None:
            opened = _is_open(lot, left, delta)
        opened = opened or _is_partial(left, lot["size"])
        self._update(
            lot["id"],
            {
                "amount": left,
                "opened": opened,
                "opened_on": _opened_on(lot, left, opened),
                "removed_at": None if left > 0 else time.time(),
            },
        )
        self._log(lot["id"], delta, reason, user_id)

    def _move(
        self, lot: dict[str, Any], op: dict[str, Any], user_id: str | None
    ) -> list[str]:
        values = {
            "place": op["place"],
            "best_before": op["best_before"],
            **_moved(lot, op["place"]),
        }
        amount = op["amount"]
        if amount is None or lot["amount"] is None or amount >= lot["amount"]:
            self._update(lot["id"], values)
            return [lot["id"]]
        self._change(lot, -amount, "stock_move", user_id)
        left = self.lot(lot["id"])
        # If all that stays is closed, the open pack is the one that moved.
        opened = lot["opened"] and left is not None and not left["opened"]
        part = {**lot, **values, "id": op["new_id"], "amount": amount, "opened": opened}
        self._insert(part)
        self._log(op["new_id"], amount, "stock_move", user_id)
        return [lot["id"], op["new_id"]]

    def _cook(self, op: dict[str, Any], user_id: str | None) -> list[str]:
        """Take the ingredients of a meal, but only once."""
        cursor = self._db.conn.execute(
            "UPDATE meal SET cooked_at = ?, rev = ? "
            "WHERE id = ? AND (cooked_at IS NULL) = ?",
            (
                time.time() if op["cooked"] else None,
                self._db.next_rev(),
                op["id"],
                op["cooked"],
            ),
        )
        if cursor.rowcount:
            for take in op["takes"]:
                lot = self.lot(take["id"])
                if lot is None:
                    continue
                if take["amount"] is None:
                    self._set_removed(lot["id"], op["cooked"], "cook", user_id)
                else:
                    delta = -take["amount"] if op["cooked"] else take["amount"]
                    self._change(lot, delta, "cook", user_id)
        return [op["id"], *(take["id"] for take in op["takes"])]

    def _set_removed(
        self, lot_id: str, removed: bool, reason: str, user_id: str | None
    ) -> None:
        lot = self.lot(lot_id)
        # What was used up to the last gram does not come back this way.
        if lot is None or lot["removed"] == removed or lot["amount"] == 0:
            return
        self._update(lot_id, {"removed_at": time.time() if removed else None})
        amount = lot["amount"]
        self._log(lot_id, -amount if removed and amount else amount, reason, user_id)

    def _update(self, lot_id: str, values: dict[str, Any]) -> None:
        values = {**values, "rev": self._db.next_rev()}
        assignments = ", ".join(f"{column} = ?" for column in values)
        self._db.conn.execute(
            f"UPDATE stock_lot SET {assignments} WHERE id = ?",  # noqa: S608
            (*values.values(), lot_id),
        )

    def _log(
        self, lot_id: str, amount: float | None, reason: str, user_id: str | None
    ) -> None:
        self._db.conn.execute(
            "INSERT INTO stock_change VALUES (?, ?, ?, ?, ?)",
            (lot_id, amount, reason, user_id, time.time()),
        )

    def _keeps_one(self, product_id: str) -> bool:
        row = self._db.conn.execute(
            "SELECT reorder FROM product WHERE id = ?", (product_id,)
        ).fetchone()
        return row is not None and row["reorder"] == "one"

    def _is_last_gone(self, product_id: str) -> bool:
        """Return whether there is nothing left of what should never run out.

        Someone who bought only one is not asked for more until then.
        """
        return self._keeps_one(product_id) and not any(
            lot["product_id"] == product_id for lot in self.read()
        )

    def _is_low(self, product_id: str) -> bool:
        """Return whether it is time to buy this, as the user has set it."""
        row = self._db.conn.execute(
            "SELECT reorder, minimum FROM product "
            "WHERE id = ? AND removed_at IS NULL AND NOT always_there",
            (product_id,),
        ).fetchone()
        if row is None or row["reorder"] == "never":
            return False
        lots = [lot for lot in self.read() if lot["product_id"] == product_id]
        if not lots:
            return True
        if row["reorder"] == "empty" or any(lot["amount"] is None for lot in lots):
            return False
        if row["reorder"] == "opened":
            return all(
                lot["size"] is not None and closed_packs(lot) == 0 for lot in lots
            )
        if row["reorder"] == "one":
            # Without a size it is one pack, or it is counted by the piece.
            pieces = self._db.cookbook.products([product_id])[0]["unit"] == "stuks"
            count = sum(
                _packs(lot["amount"], lot["size"] or 1) if lot["size"] or pieces else 1
                for lot in lots
            )
            return count <= 1
        return sum(lot["amount"] for lot in lots) < (row["minimum"] or 0)

    def _put_on_list(self, product_id: str, user_id: str | None) -> list[str]:
        [product] = self._db.cookbook.products([product_id])
        listed = any(
            item["product_id"] == product_id
            or item["name"].strip().casefold() == product["name"].strip().casefold()
            for item in self._db.shopping_items()
        )
        if listed:
            return []
        size = usual_size(product)
        return [
            self._db.add_item(
                {
                    "name": product["name"],
                    "quantity": "" if size is None else _format_pack(size, product),
                    "product_id": product_id,
                    "count": None if size is None else 1,
                    "size": size,
                },
                user_id,
            )
        ]


def usual_size(product: dict[str, Any]) -> float | None:
    """Return the size that was chosen last, or else the first one."""
    sizes: list[float] = [unit["amount"] for unit in product["units"]]
    if product["last_size"] in sizes:
        return product["last_size"]
    return sizes[0] if sizes else None


def _packs(amount: float, size: float) -> int:
    """Round up, but not for the tiny differences that calculating leaves."""
    return math.ceil(amount / size - 1e-6)


def _is_partial(amount: float | None, size: float | None) -> bool:
    if amount is None or size is None:
        return False
    return abs(amount / size - round(amount / size)) > 1e-6


def closed_packs(lot: dict[str, Any]) -> int:
    """Return how many packs have not been opened."""
    return _packs(lot["amount"], lot["size"]) - bool(lot["opened"])


def _is_open(lot: dict[str, Any], left: float, delta: float) -> bool:
    """Return whether one of the packs is open after a change."""
    size = lot["size"]
    if size is None:
        return bool(lot["opened"])
    if delta < 0:
        same_pack = _packs(left, size) == _packs(lot["amount"], size)
        return same_pack or _is_partial(left, size)
    return _is_partial(left, size) or (
        bool(lot["opened"]) and not _is_partial(delta, size)
    )


def _today() -> str:
    return date.today().isoformat()


def _opened_on(lot: dict[str, Any], left: float, opened: bool) -> str | None:
    """Return since when a pack is open after a change."""
    day: str | None = lot["opened_on"]
    # What is used up keeps its day, for when someone undoes that.
    if left == 0 or (lot["amount"] == 0 and opened and day):
        return day
    if not opened:
        return None
    if lot["opened"] and (
        lot["size"] is None
        or closed_packs({**lot, "amount": left, "opened": True}) >= closed_packs(lot)
    ):
        return day
    # The next pack was opened.
    return _today()


def _moved(lot: dict[str, Any], place: str) -> dict[str, Any]:
    """Return what else changes when a lot goes to another place."""
    if lot["place"] == place:
        return {}
    if lot["place"] == "freezer":
        # In the freezer the days did not count.
        opened = {"opened_on": _today()} if lot["opened"] else {}
        return {"thawed_on": _today(), **opened}
    return {"thawed_on": None} if place == "freezer" else {}


def _format_pack(size: float, product: dict[str, Any]) -> str:
    """Write one pack the way the app does: 1 bol says more than 8 stuks."""
    names = [unit["name"] for unit in product["units"]]
    name = next(u["name"] for u in product["units"] if u["amount"] == size)
    if product["unit"] == "stuks" and size > 1 and name and names.count(name) == 1:
        return f"1 {name}"
    return format_size(size, product["unit"])


def format_size(amount: float, unit: str) -> str:
    """Write a size the way the app does, such as 1,5 l."""
    if unit != "stuks" and amount >= 1000:
        amount, unit = amount / 1000, "kg" if unit == "g" else "l"
    return f"{round(amount, 3):g} {unit}".replace(".", ",")


def _lot(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "product_id": row["product_id"],
        "name": row["name"],
        "size": row["size"],
        "amount": row["amount"],
        "opened": bool(row["opened"]),
        "opened_on": row["opened_on"],
        "place": row["place"],
        "best_before": row["best_before"],
        "thawed_on": row["thawed_on"],
        "variety": row["variety"],
        "added_at": row["added_at"],
        "removed": row["removed_at"] is not None,
        "rev": row["rev"],
    }
