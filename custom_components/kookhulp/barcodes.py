"""Which product is behind a barcode.

Like the rest of the database, everything here blocks and runs in the executor.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import TYPE_CHECKING, Any

import voluptuous as vol

from .validation import AMOUNT, ID, NAME, Changes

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


def _barcode(row: Any) -> dict[str, Any]:
    return {
        "id": row["code"],
        "product_id": row["product_id"],
        "size": row["size"],
        "variety": row["variety"],
        "removed": row["product_id"] is None,
        "rev": row["rev"],
    }
