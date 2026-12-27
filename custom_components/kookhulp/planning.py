"""Planned meals and the products that are bought every week.

Like the rest of the database, everything here blocks and runs in the executor.
"""

from __future__ import annotations

from collections.abc import Iterable
from datetime import date, timedelta
import json
import sqlite3
import time
from typing import TYPE_CHECKING, Any

import voluptuous as vol

from .cookbook import NEW_PRODUCTS, UNIT_NAME
from .validation import (
    AMOUNT,
    DAY,
    ID,
    NAME,
    PURCHASE,
    QUANTITY,
    REV,
    SLOTS,
    Changes,
    RefusedError,
    existing,
    must_write,
)

if TYPE_CHECKING:
    from .database import Database

SCHEMA = """
CREATE TABLE meal (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    slot TEXT NOT NULL,
    recipe_id TEXT REFERENCES recipe (id),
    name TEXT NOT NULL,
    servings INTEGER NOT NULL,
    listed_at REAL,
    added_by TEXT,
    removed_at REAL,
    rev INTEGER NOT NULL
);
CREATE INDEX meal_date ON meal (date);
CREATE TABLE weekly_product (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL REFERENCES product (id),
    quantity TEXT NOT NULL,
    count INTEGER,
    size REAL,
    listed_on TEXT,
    removed_at REAL,
    rev INTEGER NOT NULL
);
"""

# What a meal without a recipe needs, as JSON: a list like that of a recipe, but for
# the whole meal and without other recipes.
INGREDIENTS_SCHEMA = """
ALTER TABLE meal ADD COLUMN ingredients TEXT NOT NULL DEFAULT '[]';
"""

# Recipes that go with the meal, as a JSON list of ids. They are made for as many
# people as the meal.
MEAL_SAUCES_SCHEMA = """
ALTER TABLE meal ADD COLUMN sauces TEXT NOT NULL DEFAULT '[]';
"""

# Whether the name of the meal is that of leftovers, or of something ready to eat, in
# the stock. It is not a certain lot: part of one can go from the freezer to the
# refrigerator, and then becomes another.
LEFTOVER_SCHEMA = """
ALTER TABLE meal ADD COLUMN leftover INTEGER NOT NULL DEFAULT 0;
"""

# How long a phone still gets meals that are over.
_KEEP = timedelta(days=35)


SAVE_MEAL = {
    vol.Required("key"): ID,
    vol.Required("base_rev"): REV,
    vol.Required("meal"): {
        vol.Required("date"): DAY,
        vol.Required("slot"): vol.In(SLOTS),
        # Without a recipe it is only a name, such as eating out.
        vol.Required("recipe_id"): vol.Any(None, ID),
        vol.Required("name"): NAME,
        vol.Required("servings"): vol.All(int, vol.Range(min=1, max=100)),
        # An older app does not send this, and it then stays.
        vol.Optional("ingredients"): vol.All(
            [
                {
                    vol.Required("product_id"): ID,
                    vol.Required("amount"): vol.Any(None, AMOUNT),
                    vol.Required("unit"): vol.Any("", UNIT_NAME),
                    vol.Required("note"): vol.All(str, vol.Strip, vol.Length(max=200)),
                    vol.Required("optional"): bool,
                }
            ],
            vol.Length(max=100),
        ),
        # An older app does not send this either.
        vol.Optional("sauces"): vol.All([ID], vol.Length(max=10), vol.Unique()),
        vol.Optional("leftover"): bool,
    },
    # Products of the meal that did not exist yet.
    vol.Optional("new_products", default=list): NEW_PRODUCTS,
}
SAVE_WEEKLY = {
    vol.Required("key"): ID,
    vol.Required("base_rev"): REV,
    vol.Required("weekly"): {
        **PURCHASE,
        vol.Required("product_id"): ID,
        vol.Required("quantity"): QUANTITY,
    },
}
SET_LISTED = {
    vol.Required("date"): DAY,
    vol.Required("meals"): vol.All([ID], vol.Length(max=100)),
    vol.Required("weekly"): vol.All([ID], vol.Length(max=500)),
}


class Planning:
    """The planned meals and weekly products in the database."""

    def __init__(self, database: Database) -> None:
        """Initialize."""
        self._db = database

    def read(self) -> Changes:
        """Return what is planned, and what is bought every week."""
        since = (date.today() - _KEEP).isoformat()
        meals = self._db.conn.execute(
            "SELECT * FROM meal WHERE removed_at IS NULL AND date >= ?", (since,)
        )
        weekly = self._db.conn.execute(
            "SELECT * FROM weekly_product WHERE removed_at IS NULL"
        )
        return {
            "meals": [_meal(row) for row in meals],
            "weekly": [_weekly(row) for row in weekly],
        }

    def save_meal(self, data: dict[str, Any], user_id: str | None) -> Changes:
        """Add or replace a planned meal."""
        key, meal = data["key"], data["meal"]
        with self._db.transaction():
            current = self._read("meal", key)
            missing: dict[str, dict[str, Any]] = {}
            if meal["recipe_id"] is not None:
                meal = {**meal, "ingredients": [], "leftover": False}
            elif meal.get("leftover"):
                meal = {**meal, "ingredients": []}
            elif "ingredients" in meal:
                missing, ingredients = self._db.cookbook.match_ingredients(
                    meal["ingredients"], data["new_products"]
                )
                meal = {**meal, "ingredients": ingredients}
            if not must_write(current, meal, data["base_rev"]):
                return {"meals": [existing(current)]}
            if meal["recipe_id"] is not None:
                self._check_exists("recipe", meal["recipe_id"])
            same_name = current is not None and current["name"] == meal["name"]
            leftover = meal.get(
                "leftover", bool(same_name and current and current["leftover"])
            )
            sauces = meal.get("sauces", current["sauces"] if current else [])
            if current is None or sauces != current["sauces"]:
                for sauce_id in sauces:
                    self._check_exists("recipe", sauce_id)
            ingredients = meal.get(
                "ingredients", current["ingredients"] if current else []
            )
            product_ids = [line["product_id"] for line in ingredients]
            products = self._db.cookbook.add_products(missing, product_ids)
            # Another recipe needs other products, so those are not on the list.
            same_recipe = current and current["recipe_id"] == meal["recipe_id"]
            same_products = (
                same_recipe
                and set(product_ids)
                == {line["product_id"] for line in current["ingredients"]}
                and set(sauces) == set(current["sauces"])
            )
            self._db.conn.execute(
                "INSERT INTO meal "
                "(id, date, slot, recipe_id, name, servings, ingredients, sauces, "
                "leftover, added_by, rev) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
                "ON CONFLICT (id) DO UPDATE SET date = excluded.date, "
                "slot = excluded.slot, recipe_id = excluded.recipe_id, "
                "name = excluded.name, servings = excluded.servings, "
                "ingredients = excluded.ingredients, sauces = excluded.sauces, "
                "leftover = excluded.leftover, "
                "listed_at = CASE WHEN ? THEN listed_at END, "
                "cooked_at = CASE WHEN ? THEN cooked_at END, rev = excluded.rev",
                (
                    key,
                    meal["date"],
                    meal["slot"],
                    meal["recipe_id"],
                    meal["name"],
                    meal["servings"],
                    json.dumps(ingredients),
                    json.dumps(sauces),
                    leftover,
                    user_id,
                    self._db.next_rev(),
                    bool(same_products),
                    bool(same_recipe),
                ),
            )
            return {
                "products": products,
                "meals": [existing(self._read("meal", key))],
            }

    def set_meal_removed(self, data: dict[str, Any], user_id: str | None) -> Changes:
        """Remove or restore a planned meal."""
        meal = self._set_removed("meal", data)
        products = []
        if not data["removed"]:
            with self._db.transaction():
                products = self._db.cookbook.add_products(
                    {}, [line["product_id"] for line in meal["ingredients"]]
                )
        return {"products": products, "meals": [meal]}

    def save_weekly(self, data: dict[str, Any], user_id: str | None) -> Changes:
        """Add or replace a product that is bought every week."""
        key, weekly = data["key"], data["weekly"]
        with self._db.transaction():
            current = self._read("weekly_product", key)
            if not must_write(current, weekly, data["base_rev"]):
                return {"weekly": [existing(current)]}
            self._check_exists("product", weekly["product_id"])
            double = self._db.conn.execute(
                "SELECT 1 FROM weekly_product WHERE product_id = ? AND id != ? "
                "AND removed_at IS NULL",
                (weekly["product_id"], key),
            ).fetchone()
            if double:
                raise RefusedError("name_taken", "This is a weekly product already")
            self._db.conn.execute(
                "INSERT INTO weekly_product "
                "(id, product_id, quantity, count, size, rev) "
                "VALUES (?, ?, ?, ?, ?, ?) "
                "ON CONFLICT (id) DO UPDATE SET product_id = excluded.product_id, "
                "quantity = excluded.quantity, count = excluded.count, "
                "size = excluded.size, rev = excluded.rev",
                (
                    key,
                    weekly["product_id"],
                    weekly["quantity"],
                    weekly["count"],
                    weekly["size"],
                    self._db.next_rev(),
                ),
            )
            changes = {"weekly": [existing(self._read("weekly_product", key))]}
            if weekly["size"] is not None and self._db.cookbook.remember_size(
                weekly["product_id"], weekly["size"]
            ):
                changes["products"] = self._db.cookbook.products([weekly["product_id"]])
            return changes

    def set_weekly_removed(self, data: dict[str, Any], user_id: str | None) -> Changes:
        """Remove or restore a product that is bought every week."""
        return {"weekly": [self._set_removed("weekly_product", data)]}

    def set_listed(self, data: dict[str, Any], user_id: str | None) -> Changes:
        """Remember what went to the shopping list, so it does not go there twice."""
        with self._db.transaction():
            for key in data["meals"]:
                meal = existing(self._read("meal", key))
                if meal["listed"] or meal["removed"]:
                    raise RefusedError("conflict", "This meal is on the list already")
                self._db.conn.execute(
                    "UPDATE meal SET listed_at = ?, rev = ? WHERE id = ?",
                    (time.time(), self._db.next_rev(), key),
                )
            for key in data["weekly"]:
                self._db.conn.execute(
                    "UPDATE weekly_product SET listed_on = ?, rev = ? WHERE id = ?",
                    (data["date"], self._db.next_rev(), key),
                )
            return {
                "meals": self.meals(data["meals"]),
                "weekly": [
                    existing(self._read("weekly_product", key))
                    for key in data["weekly"]
                ],
            }

    def meals(self, ids: Iterable[str]) -> list[dict[str, Any]]:
        """Return those of these meals that exist, also if they were removed."""
        return [meal for key in ids if (meal := self._read("meal", key)) is not None]

    def is_planned(self, product_id: str) -> bool:
        """Return if a meal without a recipe still needs this product."""
        row = self._db.conn.execute(
            "SELECT 1 FROM meal, json_each(meal.ingredients) AS line "
            "WHERE line.value ->> 'product_id' = ? AND meal.date >= ? "
            "AND meal.cooked_at IS NULL AND meal.removed_at IS NULL",
            (product_id, date.today().isoformat()),
        ).fetchone()
        return row is not None

    def _check_exists(self, table: str, key: str) -> None:
        row = self._db.conn.execute(
            f"SELECT 1 FROM {table} WHERE id = ? AND removed_at IS NULL",  # noqa: S608
            (key,),
        ).fetchone()
        if row is None:
            raise RefusedError("not_found", f"This {table} does not exist")

    def _set_removed(self, table: str, data: dict[str, Any]) -> dict[str, Any]:
        with self._db.transaction():
            existing(self._read(table, data["key"]))
            self._db.conn.execute(
                f"UPDATE {table} SET removed_at = ?, rev = ? WHERE id = ?",  # noqa: S608
                (
                    time.time() if data["removed"] else None,
                    self._db.next_rev(),
                    data["key"],
                ),
            )
            return existing(self._read(table, data["key"]))

    def _read(self, table: str, key: str) -> dict[str, Any] | None:
        row = self._db.conn.execute(
            f"SELECT * FROM {table} WHERE id = ?",  # noqa: S608
            (key,),
        ).fetchone()
        if row is None:
            return None
        return _meal(row) if table == "meal" else _weekly(row)


def _meal(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "date": row["date"],
        "slot": row["slot"],
        "recipe_id": row["recipe_id"],
        "name": row["name"],
        "servings": row["servings"],
        "ingredients": json.loads(row["ingredients"]),
        "sauces": json.loads(row["sauces"]),
        "leftover": bool(row["leftover"]),
        "listed": row["listed_at"] is not None,
        "cooked": row["cooked_at"] is not None,
        "removed": row["removed_at"] is not None,
        "rev": row["rev"],
    }


def _weekly(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "product_id": row["product_id"],
        "quantity": row["quantity"],
        "count": row["count"],
        "size": row["size"],
        "listed_on": row["listed_on"],
        "removed": row["removed_at"] is not None,
        "rev": row["rev"],
    }
