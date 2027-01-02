"""What the app can ask for, apart from how the question gets here.

This does not need Home Assistant: the Android app uses it too.
"""

from collections.abc import Callable
from typing import Any

import voluptuous as vol

from .cookbook import SAVE_PRODUCT, SAVE_RECIPE
from .database import Database
from .planning import SAVE_MEAL, SAVE_WEEKLY, SET_LISTED
from .settings import Settings
from .sharing import IMPORT_RECIPES, import_recipes
from .shops import SAVE_SHOP
from .validation import SET_REMOVED, Changes

SERVINGS = vol.All(int, vol.Range(min=1, max=100))

type Change = Callable[[Database, dict[str, Any], str | None], Changes]

# These need a connection, unlike changes of the shopping list.
CHANGES: list[tuple[str, dict[Any, Any], Change]] = [
    ("product/save", SAVE_PRODUCT, lambda db, *args: db.cookbook.save_product(*args)),
    (
        "product/set_removed",
        SET_REMOVED,
        lambda db, *args: db.cookbook.set_product_removed(*args),
    ),
    ("recipe/save", SAVE_RECIPE, lambda db, *args: db.cookbook.save_recipe(*args)),
    (
        "recipe/set_removed",
        SET_REMOVED,
        lambda db, *args: db.cookbook.set_recipe_removed(*args),
    ),
    ("recipe/import", IMPORT_RECIPES, import_recipes),
    ("meal/save", SAVE_MEAL, lambda db, *args: db.planning.save_meal(*args)),
    (
        "meal/set_removed",
        SET_REMOVED,
        lambda db, *args: db.planning.set_meal_removed(*args),
    ),
    ("weekly/save", SAVE_WEEKLY, lambda db, *args: db.planning.save_weekly(*args)),
    (
        "weekly/set_removed",
        SET_REMOVED,
        lambda db, *args: db.planning.set_weekly_removed(*args),
    ),
    (
        "planning/set_listed",
        SET_LISTED,
        lambda db, *args: db.planning.set_listed(*args),
    ),
    ("shop/save", SAVE_SHOP, lambda db, *args: db.shops.save(*args)),
    ("shop/set_removed", SET_REMOVED, lambda db, *args: db.shops.set_removed(*args)),
]


def all_kinds(changes: Changes) -> Changes:
    """Fill in the kinds without a change, so the app does not have to check."""
    kinds = ["items", "products", "recipes", "meals", "weekly", "stock", "shops"]
    kinds += ["barcodes", "settings"]
    return {kind: changes.get(kind, []) for kind in kinds}


def read_all(database: Database, settings: Settings) -> Changes:
    """Return everything that the app shows."""
    return {
        "items": database.shopping_items(),
        **database.cookbook.read(),
        **database.planning.read(),
        "stock": database.stock.read(),
        **database.shops.read(),
        **database.barcodes.read(),
        "settings": [settings.as_row()],
    }
