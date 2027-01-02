"""Products and recipes.

Like the rest of the database, everything here blocks and runs in the executor.
"""

from __future__ import annotations

from collections.abc import Iterable
import json
import time
from typing import TYPE_CHECKING, Any

import voluptuous as vol

from .spoons import teaspoon_of
from .validation import (
    AMOUNT,
    ID,
    NAME,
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
CREATE TABLE product (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    unit TEXT NOT NULL,
    removed_at REAL,
    rev INTEGER NOT NULL
);
CREATE TABLE product_unit (
    product_id TEXT NOT NULL REFERENCES product (id),
    position INTEGER NOT NULL,
    name TEXT NOT NULL,
    amount REAL NOT NULL,
    PRIMARY KEY (product_id, position)
);
CREATE TABLE product_alias (
    product_id TEXT NOT NULL REFERENCES product (id),
    position INTEGER NOT NULL,
    name TEXT NOT NULL,
    PRIMARY KEY (product_id, position)
);
CREATE TABLE product_substitute (
    product_id TEXT NOT NULL REFERENCES product (id),
    position INTEGER NOT NULL,
    substitute_id TEXT NOT NULL REFERENCES product (id),
    PRIMARY KEY (product_id, position)
);
CREATE TABLE recipe (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    servings INTEGER NOT NULL,
    minutes INTEGER,
    method TEXT NOT NULL,
    source TEXT NOT NULL,
    added_by TEXT,
    added_at REAL NOT NULL,
    changed_by TEXT,
    changed_at REAL NOT NULL,
    removed_at REAL,
    rev INTEGER NOT NULL
);
CREATE TABLE recipe_ingredient (
    recipe_id TEXT NOT NULL REFERENCES recipe (id),
    position INTEGER NOT NULL,
    product_id TEXT NOT NULL REFERENCES product (id),
    amount REAL,
    unit TEXT NOT NULL,
    note TEXT NOT NULL,
    optional INTEGER NOT NULL,
    PRIMARY KEY (recipe_id, position)
);
CREATE INDEX recipe_ingredient_product ON recipe_ingredient (product_id);
"""

# A size without a name, such as 350 g, is a product_unit with an empty name.
SIZES_SCHEMA = """
ALTER TABLE product ADD COLUMN last_size REAL;
"""

# Another recipe can be part of a recipe, such as pasta sauce. Such an ingredient
# has a part_id instead of a product_id, and its amount is a number of servings.
# SQLite can only make a column optional by copying the table.
PARTS_SCHEMA = """
ALTER TABLE recipe_ingredient RENAME TO old_ingredient;
CREATE TABLE recipe_ingredient (
    recipe_id TEXT NOT NULL REFERENCES recipe (id),
    position INTEGER NOT NULL,
    product_id TEXT REFERENCES product (id),
    part_id TEXT REFERENCES recipe (id),
    amount REAL,
    unit TEXT NOT NULL,
    note TEXT NOT NULL,
    optional INTEGER NOT NULL,
    PRIMARY KEY (recipe_id, position),
    CHECK ((product_id IS NULL) <> (part_id IS NULL))
);
INSERT INTO recipe_ingredient
    SELECT recipe_id, position, product_id, NULL, amount, unit, note, optional
    FROM old_ingredient;
DROP TABLE old_ingredient;
CREATE INDEX recipe_ingredient_product ON recipe_ingredient (product_id);
CREATE INDEX recipe_ingredient_part ON recipe_ingredient (part_id);
"""

# What never has to be bought and never runs out.
_TAP_WATER = ("water", "kraanwater")
ALWAYS_THERE_SCHEMA = f"""
ALTER TABLE product ADD COLUMN always_there INTEGER NOT NULL DEFAULT 0;
UPDATE product SET always_there = 1, reorder = 'never'
    WHERE lower(trim(name)) IN {_TAP_WATER};
"""  # noqa: S608

# Until now a teaspoon of something new made it a product in milliliters. Correct
# that for what is sold in grams, unless something was already counted in it.
TEASPOON_SCHEMA = """
ALTER TABLE product ADD COLUMN teaspoon REAL;
UPDATE product SET unit = 'g'
    WHERE teaspoon_of(name) IS NOT NULL AND minimum IS NULL
    AND id NOT IN (SELECT product_id FROM product_unit)
    AND id NOT IN (SELECT product_id FROM stock_lot)
    AND (unit = 'ml' OR unit = 'stuks' AND id IN (
        SELECT product_id FROM recipe_ingredient WHERE unit IN ('tl', 'el')
    ) AND id NOT IN (
        SELECT product_id FROM recipe_ingredient
        WHERE product_id IS NOT NULL AND unit NOT IN ('', 'tl', 'el')
    ));
UPDATE product SET teaspoon = teaspoon_of(name) WHERE unit = 'g';
"""

# A variant is a complete recipe that belongs to another one, the main recipe.
VARIANTS_SCHEMA = """
ALTER TABLE recipe ADD COLUMN variant_of TEXT REFERENCES recipe (id);
"""

# For which meals it is, as a JSON list. All recipes until now were for dinner.
KINDS_SCHEMA = """
ALTER TABLE recipe ADD COLUMN kinds TEXT NOT NULL DEFAULT '["dinner"]';
"""

# A sauce is not a meal by itself. Until now it could only be for dinner. Whoever
# chose something else did so on purpose. The sauces of a recipe, as a JSON list of
# ids, are what to choose from when it is planned.
SAUCES_SCHEMA = """
UPDATE recipe SET kinds = '["sauce"]' WHERE kinds = '["dinner"]' AND is_sauce(name);
ALTER TABLE recipe ADD COLUMN sauces TEXT NOT NULL DEFAULT '[]';
"""

# What a recipe is for: a meal, or a sauce to go with one.
KINDS = [*SLOTS, "sauce"]

UNIT_NAME = vol.All(str, vol.Strip, vol.Length(min=1, max=30))

_PRODUCT_FIELDS = {
    vol.Required("name"): NAME,
    # Everything about a product is counted in this unit.
    vol.Required("unit"): vol.In(["g", "ml", "stuks"]),
    # The sizes in which it is sold, such as 350 g, or with a name: 1 blik = 400 g.
    vol.Optional("units", default=list): vol.All(
        [
            {
                vol.Required("name"): vol.Any("", UNIT_NAME),
                vol.Required("amount"): AMOUNT,
            }
        ],
        vol.Length(max=20),
    ),
    # Other names for the same product, such as uien for ui.
    vol.Optional("aliases", default=list): vol.All([NAME], vol.Length(max=50)),
    # Products that may take its place in a recipe, such as rode ui for ui. This
    # does not work the other way around: a recipe with rode ui needs rode ui.
    vol.Optional("substitutes", default=list): vol.All([ID], vol.Length(max=50)),
    # An older app does not send the rest, which then stays as it is.
    # The weight in grams. Without it we make an estimate.
    vol.Optional("teaspoon"): vol.Any(
        None, vol.All(vol.Any(int, float), vol.Range(min=0.1, max=50))
    ),
    # Such as water: it is not bought, and a recipe never lacks it.
    vol.Optional("always_there"): bool,
    # Whether we keep track of how much there is, or only of whether there is any.
    vol.Optional("counted"): bool,
    # When it goes to the shopping list by itself.
    vol.Optional("reorder"): vol.In(["never", "one", "opened", "minimum", "empty"]),
    vol.Optional("minimum"): vol.Any(None, AMOUNT),
    # In the refrigerator. 0 is for what can be cooked frozen.
    vol.Optional("thaw_hours"): vol.Any(
        None, vol.All(vol.Any(int, float), vol.Range(min=0, max=240))
    ),
    # How long it stays good once it is open. 0 is for when that does not matter.
    vol.Optional("opened_days"): vol.Any(None, vol.All(int, vol.Range(min=0, max=365))),
    # Where it is bought.
    vol.Optional("shop_id"): vol.Any(None, ID),
}
_OPTIONAL_COLUMNS = (
    "teaspoon",
    "always_there",
    "counted",
    "reorder",
    "minimum",
    "thaw_hours",
    "opened_days",
    "shop_id",
    "shop_position",
)
NEW_PRODUCTS = vol.All(
    [{vol.Required("id"): ID, **_PRODUCT_FIELDS}], vol.Length(max=100)
)


def _product_or_part(ingredient: dict[str, Any]) -> dict[str, Any]:
    if (ingredient["product_id"] is None) == (ingredient["part_id"] is None):
        raise vol.Invalid("expected either a product_id or a part_id")
    if ingredient["part_id"] is not None and ingredient["amount"] is None:
        raise vol.Invalid("expected the number of servings of the part")
    return ingredient


# "key" is the id: in a message, "id" is the number of the message itself.
# base_rev is the version that the user started from, or 0 for something new.
SAVE_PRODUCT = {
    vol.Required("key"): ID,
    vol.Required("base_rev"): REV,
    vol.Required("product"): _PRODUCT_FIELDS,
    # Substitutes that did not exist yet.
    vol.Optional("new_products", default=list): NEW_PRODUCTS,
}
SAVE_RECIPE = {
    vol.Required("key"): ID,
    vol.Required("base_rev"): REV,
    vol.Required("recipe"): {
        vol.Required("name"): NAME,
        # The main recipe. An older app does not send this, and it then stays.
        vol.Optional("variant_of"): vol.Any(None, ID),
        # An older app does not send this either.
        vol.Optional("kinds"): vol.All(
            [vol.In(KINDS)],
            vol.Length(min=1),
            lambda kinds: [kind for kind in KINDS if kind in kinds],
        ),
        vol.Optional("sauces"): vol.All([ID], vol.Length(max=50), vol.Unique()),
        vol.Required("servings"): vol.All(int, vol.Range(min=1, max=100)),
        vol.Required("minutes"): vol.Any(None, vol.All(int, vol.Range(1, 10000))),
        vol.Required("method"): vol.All(str, vol.Strip, vol.Length(max=20000)),
        vol.Required("source"): vol.All(str, vol.Strip, vol.Length(max=500)),
        vol.Required("ingredients"): vol.All(
            [
                vol.All(
                    {
                        vol.Required("product_id"): vol.Any(None, ID),
                        vol.Optional("part_id", default=None): vol.Any(None, ID),
                        vol.Required("amount"): vol.Any(None, AMOUNT),
                        vol.Required("unit"): vol.Any("", UNIT_NAME),
                        vol.Required("note"): vol.All(
                            str, vol.Strip, vol.Length(max=200)
                        ),
                        vol.Required("optional"): bool,
                    },
                    _product_or_part,
                )
            ],
            vol.Length(max=100),
        ),
    },
    # Products in the recipe that did not exist yet.
    vol.Optional("new_products", default=list): NEW_PRODUCTS,
}


class Cookbook:
    """The products and recipes in the database.

    A phone sends a whole recipe or product at once, with the version that the
    user started from. If someone else saved a newer version in the meantime,
    the change is refused instead of wiping out theirs.
    """

    def __init__(self, database: Database) -> None:
        """Initialize."""
        self._db = database

    def read(self) -> Changes:
        """Return all products and recipes that have not been removed."""
        return {
            "products": self._read("product", self._product),
            "recipes": self._read("recipe", self._recipe),
        }

    def save_product(self, data: dict[str, Any], user_id: str | None) -> Changes:
        """Add or replace a product, together with its new substitutes."""
        product_id = data["key"]
        with self._db.transaction():
            missing, ids = self._match_new_products(data["new_products"])
            product = {
                **data["product"],
                "aliases": _unique_names(data["product"]),
                "substitutes": [
                    key
                    for key in dict.fromkeys(
                        ids.get(key, key) for key in data["product"]["substitutes"]
                    )
                    if key != product_id
                ],
            }
            current = self._product(product_id)
            if current is None or "teaspoon" in product:
                product["teaspoon"] = _teaspoon(product)
            if current is None:
                product = {**self._db.shops.last_of(product["name"]), **product}
            if product.get("shop_id") is not None:
                existing(self._db.shops.get(product["shop_id"]))
            if not must_write(current, product, data["base_rev"]):
                return {"products": [current], "recipes": []}
            self._check_names(product_id, product)
            if (
                current is not None
                and current["unit"] != product["unit"]
                and self._in_stock(product_id)
            ):
                raise RefusedError("unit_in_use", "The stock is counted in this unit")
            self._write_new_products(missing)
            self._write_product(product_id, product)
            restored = self._restore_products(product["substitutes"])
            # Only now, because a new substitute can have the same name.
            self._check_names(product_id, product)
            return {
                "products": self.products([*missing, *restored, product_id]),
                "recipes": [],
            }

    def set_product_removed(self, data: dict[str, Any], user_id: str | None) -> Changes:
        """Remove or restore a product."""
        product_id = data["key"]
        with self._db.transaction():
            product = existing(self._product(product_id))
            if data["removed"]:
                used = self._db.conn.execute(
                    "SELECT 1 FROM recipe_ingredient JOIN recipe ON recipe.id = "
                    "recipe_id WHERE product_id = ? AND removed_at IS NULL",
                    (product_id,),
                ).fetchone()
                if (
                    used
                    or self._in_stock(product_id)
                    or self._db.planning.is_planned(product_id)
                ):
                    raise RefusedError(
                        "in_use", "This product is in a recipe, planned or in stock"
                    )
            else:
                self._check_names(product_id, product)
            self._set_removed("product", product_id, data["removed"])
            return {"products": [self._product(product_id)], "recipes": []}

    def _in_stock(self, product_id: str) -> bool:
        row = self._db.conn.execute(
            "SELECT 1 FROM stock_lot WHERE product_id = ? AND removed_at IS NULL",
            (product_id,),
        ).fetchone()
        return row is not None

    def remember_size(self, product_id: str, size: float) -> bool:
        """Make this the size to suggest next time. Returns if anything changed.

        This runs inside the transaction of a change of the shopping list.
        """
        product = self._product(product_id)
        if product is None or product["last_size"] == size:
            return False
        if all(unit["amount"] != size for unit in product["units"]):
            self._db.conn.execute(
                "INSERT INTO product_unit SELECT ?, coalesce(max(position) + 1, 0), "
                "'', ? FROM product_unit WHERE product_id = ?",
                (product_id, size, product_id),
            )
        self._db.conn.execute(
            "UPDATE product SET last_size = ?, rev = ? WHERE id = ?",
            (size, self._db.next_rev(), product_id),
        )
        return True

    def save_recipe(self, data: dict[str, Any], user_id: str | None) -> Changes:
        """Add or replace a recipe, together with its new products."""
        recipe_id = data["key"]
        with self._db.transaction():
            missing, ingredients = self.match_ingredients(
                data["recipe"]["ingredients"], data["new_products"]
            )
            recipe = {**data["recipe"], "ingredients": ingredients}

            current = self._recipe(recipe_id)
            if not must_write(current, recipe, data["base_rev"]):
                return {"products": [], "recipes": [current]}

            self._check_parts(recipe_id, recipe)
            self._check_variant(recipe_id, recipe)
            self._write_new_products(missing)
            products, parts = self._restore_ingredients(recipe)
            self.write_recipe(recipe_id, recipe, user_id)
            return {
                "products": self.products([*missing, *products]),
                "recipes": [self._recipe(key) for key in [*parts, recipe_id]],
            }

    def set_recipe_removed(self, data: dict[str, Any], user_id: str | None) -> Changes:
        """Remove or restore a recipe."""
        recipe_id = data["key"]
        with self._db.transaction():
            recipe = existing(self._recipe(recipe_id))
            products: list[str] = []
            parts: list[str] = []
            if not data["removed"]:
                products, parts = self._restore_ingredients(recipe)
            elif self._db.conn.execute(
                "SELECT 1 FROM recipe_ingredient JOIN recipe ON recipe.id = "
                "recipe_id WHERE part_id = ? AND removed_at IS NULL",
                (recipe_id,),
            ).fetchone():
                raise RefusedError("in_use", "This is part of another recipe")
            self._set_removed("recipe", recipe_id, data["removed"])
            return {
                "products": self.products(products),
                "recipes": [self._recipe(key) for key in [*parts, recipe_id]],
            }

    def _check_parts(self, recipe_id: str, recipe: dict[str, Any]) -> None:
        """Refuse a recipe that would contain itself."""
        seen: set[str] = set()
        parts = _part_ids(recipe)
        while parts:
            part_id = parts.pop()
            if part_id == recipe_id:
                raise RefusedError("cycle", "A recipe cannot be part of itself")
            if part_id not in seen:
                seen.add(part_id)
                parts += _part_ids(existing(self._recipe(part_id)))

    def _check_variant(self, recipe_id: str, recipe: dict[str, Any]) -> None:
        """Refuse a variant of a variant, so that all of them have one main recipe."""
        main_id = recipe.get("variant_of")
        if main_id is None:
            return
        has_variants = self._db.conn.execute(
            "SELECT 1 FROM recipe WHERE variant_of = ?", (recipe_id,)
        ).fetchone()
        main = existing(self._recipe(main_id)) if main_id != recipe_id else None
        if main is None or main["variant_of"] is not None or has_variants:
            raise RefusedError("cycle", "This cannot be a variant of that recipe")

    def _restore_ingredients(
        self, recipe: dict[str, Any]
    ) -> tuple[list[str], list[str]]:
        """Bring back removed products and recipes that this recipe needs."""
        products = self._restore_products(
            ingredient["product_id"]
            for ingredient in recipe["ingredients"]
            if ingredient["product_id"] is not None
        )
        parts: list[str] = []
        for part_id in dict.fromkeys(_part_ids(recipe)):
            part = existing(self._recipe(part_id))
            if part["removed"]:
                self._set_removed("recipe", part_id, False)
                more_products, more_parts = self._restore_ingredients(part)
                products += more_products
                parts += [part_id, *more_parts]
        return products, parts

    def match_ingredients(
        self, ingredients: list[dict[str, Any]], new_products: list[dict[str, Any]]
    ) -> tuple[dict[str, dict[str, Any]], list[dict[str, Any]]]:
        """Return the products to add, and the ingredients with the right ids."""
        missing, ids = self._match_new_products(new_products)
        return missing, [
            {**line, "product_id": ids.get(line["product_id"], line["product_id"])}
            for line in ingredients
        ]

    def add_products(
        self, missing: dict[str, dict[str, Any]], product_ids: Iterable[str]
    ) -> list[dict[str, Any]]:
        """Add the missing products and bring back removed ones, for a meal."""
        self._write_new_products(missing)
        restored = self._restore_products(product_ids)
        return self.products([*missing, *restored])

    def _match_new_products(
        self, products: list[dict[str, Any]]
    ) -> tuple[dict[str, dict[str, Any]], dict[str, str]]:
        """Return the products to add, and by which id each of them is known.

        The other phone may have added the same product in the meantime.
        """
        ids_by_name = self.ids_by_name()
        missing: dict[str, dict[str, Any]] = {}
        ids: dict[str, str] = {}
        for product in products:
            name = name_key(product["name"])
            if name not in ids_by_name:
                ids_by_name[name] = product["id"]
                missing[product["id"]] = product
            ids[product["id"]] = ids_by_name[name]
        return missing, ids

    def _write_new_products(self, products: dict[str, dict[str, Any]]) -> None:
        for product_id, product in products.items():
            if self._product(product_id) is not None:
                raise RefusedError("conflict", "This product id is in use")
            # A product that is added on the side only has a name and a unit. The
            # unit is that of a recipe, but what we know the weight of is sold in
            # grams.
            if product["unit"] == "ml" and teaspoon_of(product["name"]) is not None:
                product = {**product, "unit": "g"}
            self._write_product(
                product_id,
                {
                    "always_there": name_key(product["name"]) in _TAP_WATER,
                    **self._db.shops.last_of(product["name"]),
                    **product,
                    "teaspoon": _teaspoon(product),
                    "aliases": [],
                    "substitutes": [],
                },
            )

    def write_shared_product(self, product_id: str, product: dict[str, Any]) -> None:
        """Add a product of someone else, without what is about their house."""
        for key in ("reorder", "minimum", "shop_id"):
            product.pop(key, None)
        self._write_product(
            product_id,
            {
                **self._db.shops.last_of(product["name"]),
                **product,
                "teaspoon": _teaspoon(product),
                "aliases": _unique_names(product),
            },
        )

    def link_recipe(
        self, recipe_id: str, sauces: list[str], variant_of: str | None
    ) -> None:
        """Set to which other recipes a recipe belongs."""
        self._db.conn.execute(
            "UPDATE recipe SET sauces = ?, variant_of = ? WHERE id = ?",
            (json.dumps(sauces), variant_of, recipe_id),
        )

    def recipes(self, ids: Iterable[str]) -> list[dict[str, Any]]:
        """Return these recipes, also if they have been removed."""
        return [existing(self._recipe(key)) for key in ids]

    def _check_names(self, product_id: str, product: dict[str, Any]) -> None:
        """Refuse a name that already leads to another product."""
        ids_by_name = self.ids_by_name(besides=product_id)
        for name in [product["name"], *product["aliases"]]:
            if name_key(name) in ids_by_name:
                raise RefusedError("name_taken", f"Another product is called {name}")

    def _restore_products(self, product_ids: Any) -> list[str]:
        """Bring back removed products that a recipe needs."""
        restored = []
        for product_id in dict.fromkeys(product_ids):
            if existing(self._product(product_id))["removed"]:
                self._set_removed("product", product_id, False)
                restored.append(product_id)
        return restored

    def ids_by_name(self, besides: str | None = None) -> dict[str, str]:
        """Return the products by their names, in the form of name_key."""
        rows = self._db.conn.execute(
            "SELECT product_id, alias.name FROM product_alias AS alias "
            "JOIN product ON product.id = product_id WHERE removed_at IS NULL "
            "UNION ALL SELECT id, name FROM product WHERE removed_at IS NULL"
        )
        return {
            name_key(row["name"]): row["product_id"]
            for row in rows
            if row["product_id"] != besides
        }

    def _set_removed(self, table: str, row_id: str, removed: bool) -> None:
        self._db.conn.execute(
            f"UPDATE {table} SET removed_at = ?, rev = ? WHERE id = ?",  # noqa: S608
            (time.time() if removed else None, self._db.next_rev(), row_id),
        )

    def _write_product(self, product_id: str, product: dict[str, Any]) -> None:
        conn = self._db.conn
        conn.execute(
            "INSERT INTO product (id, name, unit, rev) VALUES (?, ?, ?, ?) "
            "ON CONFLICT (id) DO UPDATE SET name = excluded.name, "
            "unit = excluded.unit, rev = excluded.rev, removed_at = NULL",
            (product_id, product["name"], product["unit"], self._db.next_rev()),
        )
        if "shop_id" in product:
            # Its place was one in the other shop.
            conn.execute(
                "UPDATE product SET shop_position = NULL "
                "WHERE id = ? AND shop_id IS NOT ?",
                (product_id, product["shop_id"]),
            )
        for column in _OPTIONAL_COLUMNS:
            if column in product:
                conn.execute(
                    f"UPDATE product SET {column} = ? WHERE id = ?",  # noqa: S608
                    (product[column], product_id),
                )
        for table in ("product_unit", "product_alias", "product_substitute"):
            conn.execute(
                f"DELETE FROM {table} WHERE product_id = ?",  # noqa: S608
                (product_id,),
            )
        conn.executemany(
            "INSERT INTO product_unit VALUES (?, ?, ?, ?)",
            [
                (product_id, position, unit["name"], unit["amount"])
                for position, unit in enumerate(product["units"])
            ],
        )
        conn.executemany(
            "INSERT INTO product_alias VALUES (?, ?, ?)",
            [(product_id, *alias) for alias in enumerate(product["aliases"])],
        )
        conn.executemany(
            "INSERT INTO product_substitute VALUES (?, ?, ?)",
            [(product_id, *other) for other in enumerate(product["substitutes"])],
        )

    def write_recipe(
        self, recipe_id: str, recipe: dict[str, Any], user_id: str | None
    ) -> None:
        """Write a recipe, inside a transaction."""
        conn = self._db.conn
        now = time.time()
        conn.execute(
            "INSERT INTO recipe (id, name, servings, minutes, method, source, "
            "added_by, added_at, changed_by, changed_at, rev) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
            "ON CONFLICT (id) DO UPDATE SET name = excluded.name, "
            "servings = excluded.servings, minutes = excluded.minutes, "
            "method = excluded.method, source = excluded.source, "
            "changed_by = excluded.changed_by, changed_at = excluded.changed_at, "
            "rev = excluded.rev",
            (
                recipe_id,
                recipe["name"],
                recipe["servings"],
                recipe["minutes"],
                recipe["method"],
                recipe["source"],
                user_id,
                now,
                user_id,
                now,
                self._db.next_rev(),
            ),
        )
        if "variant_of" in recipe:
            conn.execute(
                "UPDATE recipe SET variant_of = ? WHERE id = ?",
                (recipe["variant_of"], recipe_id),
            )
        if "kinds" in recipe:
            conn.execute(
                "UPDATE recipe SET kinds = ? WHERE id = ?",
                (json.dumps(recipe["kinds"]), recipe_id),
            )
        if "sauces" in recipe:
            for sauce_id in recipe["sauces"]:
                existing(self._recipe(sauce_id))
            conn.execute(
                "UPDATE recipe SET sauces = ? WHERE id = ?",
                (json.dumps(recipe["sauces"]), recipe_id),
            )
        conn.execute("DELETE FROM recipe_ingredient WHERE recipe_id = ?", (recipe_id,))
        conn.executemany(
            "INSERT INTO recipe_ingredient VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            [
                (
                    recipe_id,
                    position,
                    ingredient["product_id"],
                    ingredient["part_id"],
                    ingredient["amount"],
                    ingredient["unit"],
                    ingredient["note"],
                    ingredient["optional"],
                )
                for position, ingredient in enumerate(recipe["ingredients"])
            ],
        )

    def _read(self, table: str, read_one: Any) -> list[dict[str, Any]]:
        rows = self._db.conn.execute(
            f"SELECT id FROM {table} WHERE removed_at IS NULL"  # noqa: S608
        ).fetchall()
        return [read_one(row["id"]) for row in rows]

    def products(self, ids: Iterable[str]) -> list[dict[str, Any]]:
        """Return these products, also if they have been removed."""
        return [existing(self._product(key)) for key in dict.fromkeys(ids)]

    def _product(self, product_id: str) -> dict[str, Any] | None:
        conn = self._db.conn
        row = conn.execute(
            "SELECT * FROM product WHERE id = ?", (product_id,)
        ).fetchone()
        if row is None:
            return None
        units = conn.execute(
            "SELECT name, amount FROM product_unit WHERE product_id = ? "
            "ORDER BY position",
            (product_id,),
        )
        aliases = conn.execute(
            "SELECT name FROM product_alias WHERE product_id = ? ORDER BY position",
            (product_id,),
        )
        substitutes = conn.execute(
            "SELECT substitute_id FROM product_substitute WHERE product_id = ? "
            "ORDER BY position",
            (product_id,),
        )
        return {
            "id": row["id"],
            "name": row["name"],
            "unit": row["unit"],
            "units": [dict(unit) for unit in units],
            "last_size": row["last_size"],
            "last_place": row["last_place"],
            "teaspoon": row["teaspoon"],
            "always_there": bool(row["always_there"]),
            "counted": bool(row["counted"]),
            "reorder": row["reorder"],
            "minimum": row["minimum"],
            "thaw_hours": row["thaw_hours"],
            "opened_days": row["opened_days"],
            "shop_id": row["shop_id"],
            "shop_position": row["shop_position"],
            "aliases": [alias["name"] for alias in aliases],
            "substitutes": [other["substitute_id"] for other in substitutes],
            "removed": row["removed_at"] is not None,
            "rev": row["rev"],
        }

    def _recipe(self, recipe_id: str) -> dict[str, Any] | None:
        conn = self._db.conn
        row = conn.execute("SELECT * FROM recipe WHERE id = ?", (recipe_id,)).fetchone()
        if row is None:
            return None
        ingredients = conn.execute(
            "SELECT product_id, part_id, amount, unit, note, optional "
            "FROM recipe_ingredient WHERE recipe_id = ? ORDER BY position",
            (recipe_id,),
        )
        return {
            "id": row["id"],
            "name": row["name"],
            "variant_of": row["variant_of"],
            "kinds": json.loads(row["kinds"]),
            "sauces": json.loads(row["sauces"]),
            "servings": row["servings"],
            "minutes": row["minutes"],
            "method": row["method"],
            "source": row["source"],
            "ingredients": [
                {**ingredient, "optional": bool(ingredient["optional"])}
                for ingredient in map(dict, ingredients)
            ],
            "added_by": row["added_by"],
            "changed_by": row["changed_by"],
            "removed": row["removed_at"] is not None,
            "rev": row["rev"],
        }


def _teaspoon(product: dict[str, Any]) -> float | None:
    """Return what the user entered or else an estimate."""
    if product["unit"] != "g":
        return None
    weight: float | None = product.get("teaspoon")
    return teaspoon_of(product["name"]) if weight is None else weight


def _part_ids(recipe: dict[str, Any]) -> list[str]:
    return [
        ingredient["part_id"]
        for ingredient in recipe["ingredients"]
        if ingredient["part_id"] is not None
    ]


def name_key(name: str) -> str:
    """Return what makes two product names the same."""
    return name.strip().casefold()


def _unique_names(product: dict[str, Any]) -> list[str]:
    """Return the aliases without doubles and without the name itself."""
    unique = {name_key(alias): alias for alias in reversed(product["aliases"])}
    unique.pop(name_key(product["name"]), None)
    return list(reversed(unique.values()))
