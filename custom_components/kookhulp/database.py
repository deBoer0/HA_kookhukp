"""Storage of Kookhulp in one SQLite file.

Everything in this module blocks, so it has to run in the executor. The caller
makes sure that only one call runs at a time.
"""

from collections.abc import Iterable, Iterator
from contextlib import contextmanager
import logging
from pathlib import Path
import sqlite3
import time
from typing import Any
from uuid import uuid4

import voluptuous as vol

from . import barcodes, cookbook, planning, shops, stock
from .sauces import is_sauce
from .spoons import teaspoon_of
from .validation import ID, IDS, NAME, PURCHASE, QUANTITY, Changes

_LOGGER = logging.getLogger(__name__)

SCHEMA_VERSION = 16

_SHOPPING_SCHEMA = """
CREATE TABLE shopping_item (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    quantity TEXT NOT NULL DEFAULT '',
    added_by TEXT,
    added_at REAL NOT NULL,
    checked_by TEXT,
    checked_at REAL,
    removed_at REAL,
    rev INTEGER NOT NULL
);
CREATE TABLE applied_op (
    op_id TEXT PRIMARY KEY,
    item_ids TEXT NOT NULL
);
CREATE TABLE meta (
    key TEXT PRIMARY KEY,
    value INTEGER NOT NULL
);
INSERT INTO meta VALUES ('rev', 0);
"""

_SHOPPING_SIZES_SCHEMA = """
ALTER TABLE shopping_item ADD COLUMN product_id TEXT REFERENCES product (id);
ALTER TABLE shopping_item ADD COLUMN count INTEGER;
ALTER TABLE shopping_item ADD COLUMN size REAL;
"""


def _op(op_type: str, fields: dict[Any, Any]) -> vol.Schema:
    return vol.Schema(
        {vol.Required("op_id"): ID, vol.Required("type"): op_type, **fields}
    )


# A phone sends what the user did, not the resulting list. That way two phones
# that were offline at the same time do not overwrite each other's changes.
_OPS = {
    "add": _op(
        "add",
        {
            vol.Required("id"): ID,
            vol.Required("name"): NAME,
            vol.Optional("quantity", default=""): QUANTITY,
            **PURCHASE,
        },
    ),
    "edit": _op(
        "edit",
        {
            vol.Required("id"): ID,
            vol.Optional("name"): NAME,
            # These belong together. An older app only sends the text, and what we
            # knew about the count and the size does not hold any more then.
            vol.Optional("quantity"): QUANTITY,
            **PURCHASE,
        },
    ),
    "check": _op("check", {vol.Required("id"): ID, vol.Required("checked"): bool}),
    "shop": _op("shop", shops.CHOOSE),
    "barcode": _op("barcode", barcodes.CHOOSE),
    "barcode_facts": _op("barcode_facts", barcodes.SET_FACTS),
    "remove": _op("remove", {vol.Required("ids"): IDS}),
    "restore": _op("restore", {vol.Required("ids"): IDS}),
    **{op_type: _op(op_type, fields) for op_type, fields in stock.OPS.items()},
}


class Database:
    """The database of Kookhulp."""

    def __init__(self, path: Path) -> None:
        """Initialize, without opening the file."""
        self.path = path
        self.copy_path = path.with_name(f"{path.stem}-backup{path.suffix}")
        self._conn: sqlite3.Connection | None = None
        self.cookbook = cookbook.Cookbook(self)
        self.planning = planning.Planning(self)
        self.stock = stock.Stock(self)
        self.shops = shops.Shops(self)
        self.barcodes = barcodes.Barcodes(self)

    @property
    def conn(self) -> sqlite3.Connection:
        """Return the open connection."""
        if self._conn is None:
            raise RuntimeError("Database is not open")
        return self._conn

    def open(self) -> None:
        """Open the database and bring the schema up to date."""
        self.path.parent.mkdir(parents=True, exist_ok=True)
        try:
            self._connect()
        except sqlite3.DatabaseError as err:
            # An OperationalError is about access or a full disk, not about a
            # damaged file. The copy does not help then.
            if isinstance(err, sqlite3.OperationalError) or not self.copy_path.exists():
                raise
            self._replace_damaged_file()
            self._connect()
        self._migrate()

    def _connect(self) -> None:
        # Calls come from different executor threads, but never at the same time.
        conn = sqlite3.connect(self.path, check_same_thread=False, isolation_level=None)
        try:
            conn.row_factory = sqlite3.Row
            # For updates of the schema.
            conn.create_function("teaspoon_of", 1, teaspoon_of, deterministic=True)
            conn.create_function("is_sauce", 1, is_sauce, deterministic=True)
            # No write-ahead log: all data is then in this one file, which is
            # what ends up in a backup.
            conn.execute("PRAGMA journal_mode = DELETE")
            conn.execute("PRAGMA synchronous = FULL")
            result = conn.execute("PRAGMA quick_check").fetchone()[0]
            if result != "ok":
                raise sqlite3.DatabaseError(f"Database is damaged: {result}")
        except BaseException:
            conn.close()
            raise
        self._conn = conn

    def _replace_damaged_file(self) -> None:
        """Continue with the copy that was made for the last backup."""
        damaged = self.path.with_name(f"{self.path.name}.damaged-{int(time.time())}")
        self.path.rename(damaged)
        # A leftover journal belongs to the damaged file. SQLite would apply it
        # to the copy.
        journal = self.path.with_name(f"{self.path.name}-journal")
        if journal.exists():
            journal.rename(damaged.with_name(f"{damaged.name}-journal"))
        self.path.write_bytes(self.copy_path.read_bytes())
        _LOGGER.error(
            "The database was damaged and has been replaced by the copy from the "
            "last backup. The damaged file is kept as %s",
            damaged,
        )

    def _migrate(self) -> None:
        version = self.conn.execute("PRAGMA user_version").fetchone()[0]
        if version > SCHEMA_VERSION:
            raise RuntimeError(
                f"The database has version {version}, but this version of Kookhulp "
                f"only knows up to {SCHEMA_VERSION}. Update Kookhulp"
            )
        # One entry for every version of the schema, starting with version 1.
        steps = [
            _SHOPPING_SCHEMA,
            cookbook.SCHEMA,
            _SHOPPING_SIZES_SCHEMA + cookbook.SIZES_SCHEMA + planning.SCHEMA,
            stock.SCHEMA,
            cookbook.PARTS_SCHEMA + cookbook.ALWAYS_THERE_SCHEMA,
            cookbook.TEASPOON_SCHEMA,
            cookbook.VARIANTS_SCHEMA,
            planning.INGREDIENTS_SCHEMA,
            cookbook.KINDS_SCHEMA,
            stock.LEFTOVERS_SCHEMA,
            cookbook.SAUCES_SCHEMA + planning.MEAL_SAUCES_SCHEMA,
            planning.LEFTOVER_SCHEMA,
            shops.SCHEMA,
            shops.ORDER_SCHEMA,
            barcodes.SCHEMA,
            barcodes.FACTS_SCHEMA,
        ]
        for number, step in enumerate(steps[version:], version + 1):
            self.conn.executescript(
                f"BEGIN; {step} PRAGMA user_version = {number}; COMMIT;"
            )

    def close(self) -> None:
        """Close the database."""
        if self._conn is not None:
            self._conn.close()
            self._conn = None

    def make_copy(self) -> None:
        """Write a consistent copy next to the database."""
        temporary = self.copy_path.with_suffix(".tmp")
        temporary.unlink(missing_ok=True)
        self.conn.execute("VACUUM INTO ?", (str(temporary),))
        temporary.replace(self.copy_path)

    @contextmanager
    def transaction(self) -> Iterator[None]:
        """Save all changes made inside, or none if something goes wrong."""
        self.conn.execute("BEGIN IMMEDIATE")
        try:
            yield
            self.conn.execute("COMMIT")
        except BaseException:
            self.conn.execute("ROLLBACK")
            raise

    def next_rev(self) -> int:
        """Return a number that is higher than that of every earlier change."""
        rev: int = self.conn.execute(
            "UPDATE meta SET value = value + 1 WHERE key = 'rev' RETURNING value"
        ).fetchone()[0]
        return rev

    def shopping_items(self) -> list[dict[str, Any]]:
        """Return the shopping list, oldest item first."""
        rows = self.conn.execute(
            "SELECT * FROM shopping_item WHERE removed_at IS NULL "
            "ORDER BY added_at, rowid"
        )
        return [_item(row) for row in rows]

    def apply_shopping_ops(
        self, ops: list[Any], user_id: str | None
    ) -> tuple[Changes, list[str]]:
        """Apply changes and return what changed and the refused op ids.

        An op that was applied before is skipped, so a phone can safely resend
        an op of which it never got the answer. What it changed is still returned.
        """
        changed: dict[str, None] = {}
        products: dict[str, None] = {}
        rejected: list[str] = []
        with self.transaction():
            for raw_op in ops:
                try:
                    op = _validate(raw_op)
                except vol.Invalid as err:
                    op_id = raw_op.get("op_id") if isinstance(raw_op, dict) else None
                    _LOGGER.warning("Refused change %s: %s", op_id, err)
                    rejected.append(str(op_id))
                    continue
                changed.update(dict.fromkeys(self._apply_once(op, user_id)))
                for row in (op, *op.get("others", ())):
                    if row.get("product_id"):
                        products[row["product_id"]] = None
            changes = {
                "items": self._items_by_id(changed),
                "products": self._existing_products(products),
                "stock": self.stock.lots(changed),
                "meals": self.planning.meals(changed),
                "barcodes": self.barcodes.rows(changed),
            }
        return changes, rejected

    def _existing_products(self, ids: Iterable[str]) -> list[dict[str, Any]]:
        return self.cookbook.products(key for key in ids if self._has_product(key))

    def _has_product(self, product_id: str) -> bool:
        row = self.conn.execute(
            "SELECT 1 FROM product WHERE id = ?", (product_id,)
        ).fetchone()
        return row is not None

    def _apply_once(self, op: dict[str, Any], user_id: str | None) -> list[str]:
        applied = self.conn.execute(
            "SELECT item_ids FROM applied_op WHERE op_id = ?", (op["op_id"],)
        ).fetchone()
        if applied is not None:
            return applied["item_ids"].split(",")

        if op["type"] in stock.OPS:
            ids = self.stock.apply(op, user_id)
        else:
            ids = op["ids"] if "ids" in op else [op["id"]]
            for item_id in ids:
                self._apply(op, item_id, user_id)
            ids = [*ids, *(row["id"] for row in op.get("others", ()) if "id" in row)]
        self.conn.execute(
            "INSERT INTO applied_op VALUES (?, ?)", (op["op_id"], ",".join(ids))
        )
        return ids

    def add_item(self, values: dict[str, Any], user_id: str | None) -> str:
        """Put something on the list without a phone asking for it."""
        item_id = uuid4().hex
        self._apply({"type": "add", **values}, item_id, user_id)
        return item_id

    def _apply(self, op: dict[str, Any], item_id: str, user_id: str | None) -> None:
        now = time.time()
        if op["type"] in ("add", "edit") and op["product_id"] is not None:
            if not self._has_product(op["product_id"]):
                op = {**op, "product_id": None, "count": None, "size": None}
            elif op["size"] is not None:
                self.cookbook.remember_size(op["product_id"], op["size"])
        if op["type"] == "shop":
            self.shops.choose(op)
            return
        if op["type"] == "barcode":
            if op["product_id"] is None or self._has_product(op["product_id"]):
                self.barcodes.choose(op)
            return
        if op["type"] == "barcode_facts":
            self.barcodes.set_facts(op)
            return
        if op["type"] == "add":
            shop = self.shops.last_of(None if op["product_id"] else op["name"])
            self.conn.execute(
                "INSERT INTO shopping_item "
                "(id, name, quantity, product_id, count, size, shop_id, "
                "shop_position, added_by, added_at, rev) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
                "ON CONFLICT DO NOTHING",
                (
                    item_id,
                    op["name"],
                    op["quantity"],
                    op["product_id"],
                    op["count"],
                    op["size"],
                    shop["shop_id"],
                    shop["shop_position"],
                    user_id,
                    now,
                    self.next_rev(),
                ),
            )
            return

        values: dict[str, Any]
        if op["type"] == "edit":
            values = {"name": op["name"]} if "name" in op else {}
            if "quantity" in op:
                values |= {key: op[key] for key in ("quantity", "count", "size")}
            if "name" in op or op["product_id"] is not None:
                values["product_id"] = op["product_id"]
        elif op["type"] == "check":
            values = {
                "checked_at": now if op["checked"] else None,
                "checked_by": user_id if op["checked"] else None,
            }
        elif op["type"] == "remove":
            values = {"removed_at": now}
        else:
            values = {"removed_at": None}
        values["rev"] = self.next_rev()
        assignments = ", ".join(f"{column} = ?" for column in values)
        self.conn.execute(
            f"UPDATE shopping_item SET {assignments} WHERE id = ?",  # noqa: S608
            (*values.values(), item_id),
        )

    def _items_by_id(self, ids: Iterable[str]) -> list[dict[str, Any]]:
        items = []
        for item_id in ids:
            row = self.conn.execute(
                "SELECT * FROM shopping_item WHERE id = ?", (item_id,)
            ).fetchone()
            if row is not None:
                items.append(_item(row))
        return items


def _validate(op: Any) -> dict[str, Any]:
    if not isinstance(op, dict):
        raise vol.Invalid("expected a dictionary")
    schema = _OPS.get(op["type"]) if isinstance(op.get("type"), str) else None
    if schema is None:
        raise vol.Invalid("unknown type")
    validated: dict[str, Any] = schema(op)
    return validated


def _item(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "quantity": row["quantity"],
        "product_id": row["product_id"],
        "count": row["count"],
        "size": row["size"],
        "shop_id": row["shop_id"],
        "shop_position": row["shop_position"],
        "added_by": row["added_by"],
        "added_at": row["added_at"],
        "checked": row["checked_at"] is not None,
        "checked_by": row["checked_by"],
        "removed": row["removed_at"] is not None,
        "rev": row["rev"],
    }
