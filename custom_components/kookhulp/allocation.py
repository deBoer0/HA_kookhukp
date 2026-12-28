"""Divide what is in the house over the planned meals.

The app does the same in frontend/src/allocation.ts, because it also has to work
without a connection. Both are tested with tests/allocation_cases.json.
"""

from __future__ import annotations

from collections.abc import Iterator
from datetime import date, datetime, time, timedelta
import math
from typing import Any
from zoneinfo import ZoneInfo

from .stock import usual_size
from .validation import SLOTS

# One of each unit in grams or milliliters, which is about the same.
_MEASURES = {
    "g": 1,
    "kg": 1000,
    "ml": 1,
    "cl": 10,
    "dl": 100,
    "l": 1000,
    "el": 15,
    "tl": 5,
}
_PACKAGES = ("blik", "pot", "pak", "pakje", "zak", "zakje", "bakje", "bol")
# What is in a pack of something that is counted, such as 8 cloves in a bulb.
_PIECES = ("teen", "plak", "blokje", "takje", "blaadje")

# For something in the freezer of which nobody has said how long it takes.
DEFAULT_THAW_HOURS = 24

# How long leftovers stay good in the refrigerator, also after thawing.
LEFTOVER_DAYS = 2

type Rows = list[dict[str, Any]]


def needed_amount(
    line: dict[str, Any], factor: float, product: dict[str, Any]
) -> float | None:
    """Return what a recipe needs in the unit of the product, or None if unknown."""
    if line["amount"] is None:
        return None
    amount: float = line["amount"] * factor
    unit = line["unit"]
    for own in product["units"]:
        if own["name"] and own["name"] == unit:
            return amount * float(own["amount"])
    if product["unit"] == "stuks":
        has_pieces = any(size["amount"] > 1 for size in product["units"])
        if unit == "stuks" or (has_pieces and unit in _PIECES):
            return amount
    if product["unit"] != "stuks" and unit in _MEASURES:
        by_weight = product["unit"] == "g" and unit not in ("g", "kg")
        # Water is 5 g per teaspoon, and most spices are a lot less.
        weight = (product.get("teaspoon") or 5) / 5 if by_weight else 1
        return amount * _MEASURES[unit] * weight
    size = usual_size(product)
    return amount * size if unit in _PACKAGES and size is not None else None


def leftover_product(name: str) -> dict[str, Any]:
    """Return leftovers as if they were a product that is counted in servings."""
    return {
        "id": None,
        "name": name,
        "leftover": True,
        "unit": "stuks",
        "units": [],
        "last_size": None,
        "substitutes": [],
        "thaw_hours": DEFAULT_THAW_HOURS,
    }


def _leftover_key(name: str) -> str:
    return name.strip().lower()


def _turn(lot: dict[str, Any]) -> int:
    """Return when to use a lot: an open pack in the freezer before a new one."""
    if lot["place"] == "freezer":
        return 1 if lot["opened"] else 3
    return 0 if lot["opened"] or lot["place"] == "fridge" else 2


def _candidates(
    product: dict[str, Any],
    products: dict[str, dict[str, Any]],
    lots: Rows,
) -> Rows:
    """Return the lots that can be used, in the order in which to use them."""
    order = [product["id"]] + [
        key
        for key in product["substitutes"]
        if key in products and products[key]["unit"] == product["unit"]
    ]
    if product.get("leftover"):
        name = _leftover_key(product["name"])
        lots = [
            lot
            for lot in lots
            if lot["product_id"] is None and _leftover_key(lot["name"]) == name
        ]
    return sorted(
        (lot for lot in lots if lot["product_id"] in order),
        key=lambda lot: (
            order.index(lot["product_id"]),
            _turn(lot),
            not lot["opened"],
            lot["best_before"] or "9999",
            lot["added_at"],
            lot["id"],
        ),
    )


def _ingredients(
    recipe: dict[str, Any],
    factor: float,
    recipes: dict[str, dict[str, Any]],
    optional: bool = False,
) -> Iterator[tuple[dict[str, Any], float, bool]]:
    """Yield the products of a recipe, also those of the recipes in it.

    With each of them the factor for its amount, and whether it may be left out.
    """
    for line in recipe["ingredients"]:
        may_skip = optional or line["optional"]
        if line.get("part_id") is None:
            yield line, factor, may_skip
        elif part := recipes.get(line["part_id"]):
            servings = line["amount"] * factor
            yield from _ingredients(
                part, servings / part["servings"], recipes, may_skip
            )


def _ingredients_of(
    meal: dict[str, Any], recipes: dict[str, dict[str, Any]]
) -> Iterator[tuple[dict[str, Any], float, bool]]:
    """Yield what a meal needs, also for the sauces that go with it."""
    # Without a recipe the meal has its own ingredients, if any.
    if recipe := recipes.get(meal["recipe_id"]):
        yield from _ingredients(recipe, meal["servings"] / recipe["servings"], recipes)
    else:
        yield from _ingredients(
            {"ingredients": meal.get("ingredients", [])}, 1, recipes
        )
    for sauce_id in meal.get("sauces", []):
        if sauce := recipes.get(sauce_id):
            yield from _ingredients(
                sauce, meal["servings"] / sauce["servings"], recipes
            )


def allocate(
    meals: Rows, recipes: Rows, products: Rows, lots: Rows
) -> dict[str, list[dict[str, Any]]]:
    """Return for every meal what each ingredient takes and what is missing.

    An amount of None in a take means: some of it.
    """
    recipes_by_id = {recipe["id"]: recipe for recipe in recipes}
    products_by_id = {product["id"]: product for product in products}
    left = {
        lot["id"]: math.inf if lot["amount"] is None else lot["amount"] for lot in lots
    }
    result: dict[str, list[dict[str, Any]]] = {}
    for meal in sorted(
        meals, key=lambda meal: (meal["date"], SLOTS.index(meal["slot"]), meal["id"])
    ):
        lines = result.setdefault(meal["id"], [])
        needs = [
            (products_by_id.get(ingredient["product_id"]), ingredient, factor, optional)
            for ingredient, factor, optional in _ingredients_of(meal, recipes_by_id)
        ]
        if meal.get("leftover"):
            serving = {"amount": 1, "unit": "stuks"}
            needs.insert(
                0, (leftover_product(meal["name"]), serving, meal["servings"], False)
            )
        for product, ingredient, factor, optional in needs:
            if product is None:
                continue
            needed = needed_amount(ingredient, factor, product)
            always_there = product.get("always_there", False)
            missing = 0 if always_there else needed
            takes = []
            for lot in (
                [] if always_there else _candidates(product, products_by_id, lots)
            ):
                if left[lot["id"]] <= 1e-6:
                    continue
                if missing is None:
                    takes.append({"lot": lot, "amount": None})
                    break
                if missing <= 1e-6:
                    break
                if left[lot["id"]] == math.inf:
                    takes.append({"lot": lot, "amount": None})
                    missing = 0
                    break
                amount = min(missing, left[lot["id"]])
                left[lot["id"]] -= amount
                missing -= amount
                takes.append({"lot": lot, "amount": amount})
            lines.append(
                {
                    "product_id": product["id"],
                    "optional": optional,
                    "needed": needed,
                    "missing": missing,
                    "takes": takes,
                }
            )
    return result


def _amount_to_thaw(take: dict[str, Any], unit: str) -> float | None:
    """Return how much to take out, or None for everything.

    Nobody takes 300 g out of a frozen pack of 500 g.
    """
    lot, amount = take["lot"], take["amount"]
    if amount is None or lot["amount"] is None:
        return None
    if lot["size"] is not None:
        amount = math.ceil(amount / lot["size"] - 1e-6) * lot["size"]
    elif unit == "stuks":
        amount = math.ceil(amount - 1e-6)
    else:
        return None
    return amount if amount < lot["amount"] else None


def find_thaws(
    data: dict[str, Rows], meal_times: dict[str, str], now: datetime
) -> Rows:
    """Return what has to come out of the freezer for meals that are still ahead."""
    zone = now.tzinfo or ZoneInfo("UTC")
    ahead = []
    for meal in data["meals"]:
        eaten_at = datetime.combine(
            date.fromisoformat(meal["date"]),
            # Dessert comes with dinner.
            time.fromisoformat(meal_times.get(meal["slot"], meal_times["dinner"])),
            zone,
        )
        if not meal["cooked"] and eaten_at > now:
            ahead.append({**meal, "eaten_at": eaten_at})
    products = {product["id"]: product for product in data["products"]}
    allocated = allocate(ahead, data["recipes"], data["products"], data["stock"])
    thaws = []
    for meal in ahead:
        parts: dict[str, dict[str, Any]] = {}
        longest = 0.0
        for line in allocated[meal["id"]]:
            for take in line["takes"]:
                lot = take["lot"]
                product = products.get(lot["product_id"]) or leftover_product(
                    lot["name"]
                )
                hours = product["thaw_hours"]
                if hours is None:
                    hours = DEFAULT_THAW_HOURS
                if lot["place"] != "freezer" or line["optional"] or hours == 0:
                    continue
                longest = max(longest, hours)
                parts[lot["id"]] = {
                    "lot": lot,
                    "product": product,
                    "amount": _amount_to_thaw(take, product["unit"]),
                }
        if parts:
            # Counted in real hours, also when summer time starts or ends.
            latest = (
                meal["eaten_at"].astimezone(ZoneInfo("UTC")) - timedelta(hours=longest)
            ).astimezone(zone)
            thaws.append(
                {"meal": meal, "parts": list(parts.values()), "latest": latest}
            )
    return thaws
