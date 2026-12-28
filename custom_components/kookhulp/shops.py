"""The shops by which the shopping list is divided.

Like the rest of the database, everything here blocks and runs in the executor.
"""

from __future__ import annotations

import time
from typing import TYPE_CHECKING, Any

import voluptuous as vol

from .validation import (
    ID,
    NAME,
    REV,
    Changes,
    RefusedError,
    existing,
    must_write,
)

if TYPE_CHECKING:
    from .database import Database

# The shop of a product is where it was bought the last time. An item has its own
# shop only if it is not in the list of products.
SCHEMA = """
CREATE TABLE shop (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    position INTEGER NOT NULL,
    removed_at REAL,
    rev INTEGER NOT NULL
);
INSERT INTO shop (id, name, position, rev) VALUES
    ('supermarkt', 'Supermarkt', 0, 0),
    ('slager', 'Slager', 1, 0),
    ('groenteboer', 'Groenteboer', 2, 0),
    ('notenkraam', 'Notenkraam', 3, 0),
    ('kaasboer', 'Kaasboer', 4, 0),
    ('poelier', 'Poelier', 5, 0);
ALTER TABLE product ADD COLUMN shop_id TEXT REFERENCES shop (id);
ALTER TABLE shopping_item ADD COLUMN shop_id TEXT REFERENCES shop (id);
"""

SAVE_SHOP = {
    vol.Required("key"): ID,
    vol.Required("base_rev"): REV,
    vol.Required("shop"): {vol.Required("name"): NAME},
}


class Shops:
    """The shops in the database.

    What belongs to a removed shop keeps pointing to it. The app shows that as if it
    has no shop, and it is right again when the shop comes back.
    """

    def __init__(self, database: Database) -> None:
        """Initialize."""
        self._db = database

    def read(self) -> Changes:
        """Return all shops that have not been removed."""
        return {"shops": [shop for shop in self._all() if not shop["removed"]]}

    def get(self, shop_id: str) -> dict[str, Any] | None:
        """Return a shop, also if it has been removed."""
        return next((shop for shop in self._all() if shop["id"] == shop_id), None)

    def save(self, data: dict[str, Any], user_id: str | None) -> Changes:
        """Add or rename a shop."""
        shop_id, name = data["key"], data["shop"]["name"]
        with self._db.transaction():
            current = self.get(shop_id)
            if not must_write(current, {"name": name}, data["base_rev"]):
                return {"shops": [current]}
            self._check_name(shop_id, name)
            if current is None and (removed := self._find(name)) is not None:
                # It was removed before, so what belonged to it does so again.
                shop_id = removed["id"]
            self._db.conn.execute(
                "INSERT INTO shop (id, name, position, rev) "
                "SELECT ?, ?, coalesce(max(position) + 1, 0), ? FROM shop WHERE true "
                "ON CONFLICT (id) DO UPDATE SET name = excluded.name, "
                "rev = excluded.rev, removed_at = NULL",
                (shop_id, name, self._db.next_rev()),
            )
            return {"shops": [self.get(shop_id)]}

    def set_removed(self, data: dict[str, Any], user_id: str | None) -> Changes:
        """Remove or restore a shop."""
        shop_id = data["key"]
        with self._db.transaction():
            shop = existing(self.get(shop_id))
            if not data["removed"]:
                self._check_name(shop_id, shop["name"])
            self._db.conn.execute(
                "UPDATE shop SET removed_at = ?, rev = ? WHERE id = ?",
                (
                    time.time() if data["removed"] else None,
                    self._db.next_rev(),
                    shop_id,
                ),
            )
            return {"shops": [self.get(shop_id)]}

    def choose(self, op: dict[str, Any]) -> None:
        """Remember where something on the shopping list is bought."""
        shop_id = op["shop_id"]
        if shop_id is not None and self.get(shop_id) is None:
            shop_id = None
        # The product if there is one, so that it is right the next time too.
        product = self._db.conn.execute(
            "UPDATE product SET shop_id = ?, rev = ? WHERE id = ?",
            (shop_id, self._db.next_rev(), op["product_id"]),
        )
        if product.rowcount == 0:
            self._db.conn.execute(
                "UPDATE shopping_item SET shop_id = ?, rev = ? WHERE id = ?",
                (shop_id, self._db.next_rev(), op["id"]),
            )

    def last_of(self, name: str) -> str | None:
        """Return the shop of what was on the list before under this name."""
        row = self._db.conn.execute(
            "SELECT shop_id FROM shopping_item WHERE name = ? COLLATE NOCASE "
            "AND product_id IS NULL ORDER BY added_at DESC, rowid DESC LIMIT 1",
            (name.strip(),),
        ).fetchone()
        return row["shop_id"] if row else None

    def _check_name(self, shop_id: str, name: str) -> None:
        other = self._find(name)
        if other is not None and other["id"] != shop_id and not other["removed"]:
            raise RefusedError("name_taken", f"Another shop is called {name}")

    def _find(self, name: str) -> dict[str, Any] | None:
        """Return the shop with this name, preferably one that still exists."""
        shops = [
            shop for shop in self._all() if shop["name"].casefold() == name.casefold()
        ]
        return min(shops, key=lambda shop: shop["removed"], default=None)

    def _all(self) -> list[dict[str, Any]]:
        rows = self._db.conn.execute("SELECT * FROM shop ORDER BY position")
        return [
            {
                "id": row["id"],
                "name": row["name"],
                "position": row["position"],
                "removed": row["removed_at"] is not None,
                "rev": row["rev"],
            }
            for row in rows
        ]
