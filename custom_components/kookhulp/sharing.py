"""Add recipes from a file that somebody else made with Kookhulp.

Their ids mean nothing here. Products are matched by name, and a recipe with a name
that is here already stays as it is. The app makes the file: frontend/src/share.ts.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any
from uuid import uuid4

import voluptuous as vol

from .cookbook import SAVE_PRODUCT, SAVE_RECIPE, name_key
from .validation import ID, Changes, RefusedError

if TYPE_CHECKING:
    from .database import Database

type Rows = list[dict[str, Any]]


def _with_id(fields: dict[Any, Any]) -> dict[Any, Any]:
    return {vol.Required("id"): ID, **fields}


IMPORT_RECIPES = {
    vol.Required("recipes"): vol.All(
        [_with_id(SAVE_RECIPE["recipe"])], vol.Length(min=1, max=2000)
    ),
    vol.Required("products"): vol.All(
        [_with_id(SAVE_PRODUCT["product"])], vol.Length(max=5000)
    ),
}


def import_recipes(
    database: Database, data: dict[str, Any], user_id: str | None
) -> Changes:
    """Add the recipes that are not here yet, with the products they need."""
    cookbook = database.cookbook
    with database.transaction():
        known = {name_key(row["name"]): row["id"] for row in cookbook.read()["recipes"]}
        ids = {}
        new = []
        for recipe in data["recipes"]:
            key = name_key(recipe["name"])
            if key not in known:
                new.append(recipe)
            ids[recipe["id"]] = known.get(key) or uuid4().hex
        _check_parts(new, ids)
        product_ids, products = _add_products(database, data["products"], new)
        for recipe in new:
            lines = [
                {
                    **line,
                    "product_id": _find(product_ids, line["product_id"]),
                    "part_id": _find(ids, line["part_id"]),
                }
                for line in recipe["ingredients"]
            ]
            cookbook.write_recipe(
                ids[recipe["id"]],
                {**recipe, "ingredients": lines, "sauces": [], "variant_of": None},
                user_id,
            )
        # These can be about recipes further on in the file.
        for recipe in new:
            sauces = [ids[key] for key in recipe.get("sauces", []) if key in ids]
            cookbook.link_recipe(
                ids[recipe["id"]],
                list(dict.fromkeys(sauces)),
                _main_of(recipe, data["recipes"], ids, database),
            )
        return {
            "products": cookbook.products(products),
            "recipes": cookbook.recipes(ids[recipe["id"]] for recipe in new),
        }


def _find(ids: dict[str, str], key: str | None) -> str | None:
    if key is None:
        return None
    if key not in ids:
        raise RefusedError("invalid_file", "Something in this file is missing")
    return ids[key]


def _check_parts(new: Rows, ids: dict[str, str]) -> None:
    """Refuse recipes that contain themselves.

    What is here already cannot contain something new, so only these matter.
    """
    left = {
        recipe["id"]: {line["part_id"] for line in recipe["ingredients"]}
        for recipe in new
    }
    while left:
        ready = [key for key, parts in left.items() if not parts & left.keys()]
        if not ready:
            raise RefusedError("invalid_file", "A recipe cannot be part of itself")
        for key in ready:
            del left[key]


def _main_of(
    recipe: dict[str, Any], rows: Rows, ids: dict[str, str], database: Database
) -> str | None:
    """Return the main recipe of a variant, if that can be its main recipe here."""
    main_id = ids.get(recipe.get("variant_of") or "")
    if main_id is None or main_id == ids[recipe["id"]]:
        return None
    main = next(row for row in rows if row["id"] == recipe["variant_of"])
    [here] = database.cookbook.recipes([main_id])
    # A variant of a variant does not exist.
    if here["variant_of"] is not None or main.get("variant_of") is not None:
        return None
    return main_id


def _add_products(
    database: Database, rows: Rows, recipes: Rows
) -> tuple[dict[str, str], list[str]]:
    """Return by which id each product is known here, and which of them are new."""
    cookbook = database.cookbook
    by_id = {row["id"]: row for row in rows}
    needed = dict.fromkeys(
        line["product_id"]
        for recipe in recipes
        for line in recipe["ingredients"]
        if line["product_id"] in by_id
    )
    for key in list(needed):
        needed |= dict.fromkeys(
            other for other in by_id[key]["substitutes"] if other in by_id
        )
    names = cookbook.ids_by_name()
    ids: dict[str, str] = {}
    added = []
    for key in needed:
        row = by_id[key]
        # Its own name says more than another name for it.
        found = [names.get(name_key(name)) for name in (row["name"], *row["aliases"])]
        ids[key] = next(filter(None, found), None) or uuid4().hex
        if any(found):
            continue
        added.append(key)
        for name in (row["name"], *row["aliases"]):
            names[name_key(name)] = ids[key]
    for key in added:
        substitutes = [
            ids[other] for other in by_id[key]["substitutes"] if other in ids
        ]
        cookbook.write_shared_product(
            ids[key],
            {
                **by_id[key],
                "substitutes": [
                    other for other in dict.fromkeys(substitutes) if other != ids[key]
                ],
            },
        )
    return ids, [ids[key] for key in added]
