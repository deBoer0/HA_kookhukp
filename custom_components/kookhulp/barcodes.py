"""Which product is behind a barcode.

Like the rest of the database, everything here blocks and runs in the executor.
"""

from __future__ import annotations

from collections.abc import Iterable
import json
from typing import TYPE_CHECKING, Any

import voluptuous as vol

from .validation import AMOUNT, DAY, ID, NAME, Changes

if TYPE_CHECKING:
    from .database import Database

# The size is what is in one pack, in the unit of the product. Without one it is a
# single piece, or we do not know how much is in it. The variety is for a product that
# stands for several, such as penne for pasta: recipes only ask for pasta. Each pack in
# the stock has it too.
SCHEMA = """
CREATE TABLE barcode (
    code TEXT PRIMARY KEY,
    product_id TEXT REFERENCES product (id),
    size REAL,
    variety TEXT,
    rev INTEGER NOT NULL
);
ALTER TABLE stock_lot ADD COLUMN variety TEXT;
"""

# What Open Food Facts says about the pack, as JSON. This belongs to the code and not to
# the product: one kind of pasta can have egg in it, and another not.
FACTS_SCHEMA = "ALTER TABLE barcode ADD COLUMN facts TEXT;"

# The app turns the 12 digits of an American code into 13.
CODE = vol.All(str, vol.Match(r"^(?:[0-9]{8}|[0-9]{13})\Z"))

# What someone chose for a code, from now on. This can wait on a phone without a
# connection, like the changes of the stock.
CHOOSE = {
    vol.Required("id"): CODE,
    # Null: it does not belong to a product any more.
    vol.Required("product_id"): vol.Any(None, ID),
    vol.Optional("size", default=None): vol.Any(None, AMOUNT),
    vol.Optional("variety", default=None): vol.Any(None, NAME),
}

# Per 100 g or ml, the energy in kcal and the rest in grams.
_NUTRIENT = vol.Any(None, vol.All(vol.Any(int, float), vol.Range(min=0, max=1000)))
_NUTRIENTS = ["kcal", "fat", "saturated", "carbs", "sugars", "fiber", "protein", "salt"]
_TAGS = vol.All([NAME], vol.Length(max=50))

SET_FACTS = {
    vol.Required("id"): CODE,
    vol.Required("facts"): vol.Any(
        None,
        vol.Schema(
            {
                # When it was looked up, because what is in a pack can change.
                vol.Required("day"): DAY,
                vol.Required("nutrition"): vol.Any(
                    None,
                    vol.Schema(
                        {
                            vol.Required("per"): vol.In(["g", "ml"]),
                            **{
                                vol.Optional(key, default=None): _NUTRIENT
                                for key in _NUTRIENTS
                            },
                        }
                    ),
                ),
                # Empty means that nobody filled it in, and not that there are none.
                vol.Required("allergens"): _TAGS,
                vol.Required("traces"): _TAGS,
            }
        ),
    ),
}


class Barcodes:
    """The barcodes in the database.

    The code of a removed product keeps pointing to it. The app treats that as a code
    that it does not know, and it is right again when the product comes back.
    """

    def __init__(self, database: Database) -> None:
        """Initialize."""
        self._db = database

    def read(self) -> Changes:
        """Return all codes that belong to a product."""
        rows = self._db.conn.execute(
            "SELECT * FROM barcode WHERE product_id IS NOT NULL ORDER BY code"
        )
        return {"barcodes": [_barcode(row) for row in rows]}

    def rows(self, codes: Iterable[str]) -> list[dict[str, Any]]:
        """Return those of these codes that are known, also if they were taken away."""
        found = (
            self._db.conn.execute(
                "SELECT * FROM barcode WHERE code = ?", (code,)
            ).fetchone()
            for code in codes
        )
        return [_barcode(row) for row in found if row is not None]

    def choose(self, op: dict[str, Any]) -> None:
        """Remember the product of a code."""
        self._db.conn.execute(
            "INSERT INTO barcode (code, product_id, size, variety, rev) "
            "VALUES (?, ?, ?, ?, ?) "
            "ON CONFLICT (code) DO UPDATE SET product_id = excluded.product_id, "
            "size = excluded.size, variety = excluded.variety, rev = excluded.rev",
            (
                op["id"],
                op["product_id"],
                op["size"] if op["product_id"] else None,
                op["variety"] if op["product_id"] else None,
                self._db.next_rev(),
            ),
        )

    def set_facts(self, op: dict[str, Any]) -> None:
        """Remember what is in the pack with this code, if we know the code."""
        facts = op["facts"]
        self._db.conn.execute(
            "UPDATE barcode SET facts = ?, rev = ? WHERE code = ?",
            (
                None if facts is None else json.dumps(facts),
                self._db.next_rev(),
                op["id"],
            ),
        )


def _barcode(row: Any) -> dict[str, Any]:
    return {
        "id": row["code"],
        "product_id": row["product_id"],
        "size": row["size"],
        "variety": row["variety"],
        "facts": None if row["facts"] is None else json.loads(row["facts"]),
        "removed": row["product_id"] is None,
        "rev": row["rev"],
    }
