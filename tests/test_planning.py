"""Tests for planned meals and weekly products."""

from collections.abc import Iterator
from datetime import date, timedelta
from pathlib import Path
from typing import Any

import pytest
import voluptuous as vol

from custom_components.kookhulp.database import Database
from custom_components.kookhulp.planning import SAVE_MEAL, SAVE_WEEKLY
from custom_components.kookhulp.validation import RefusedError

TODAY = date.today().isoformat()


@pytest.fixture
def database(tmp_path: Path) -> Iterator[Database]:
    """Return a database with a recipe and a product."""
    database = Database(tmp_path / "kookhulp.db")
    database.open()
    for key in ("saus", "soep"):
        database.cookbook.save_recipe(
            {
                "key": key,
                "base_rev": 0,
                "recipe": {
                    "name": key,
                    "servings": 4,
                    "minutes": None,
                    "method": "",
                    "source": "",
                    "ingredients": [],
                },
                "new_products": [],
            },
            "rene",
        )
    database.cookbook.save_product(
        {
            "key": "melk",
            "base_rev": 0,
            "product": {
                "name": "Melk",
                "unit": "ml",
                "units": [],
                "aliases": [],
                "substitutes": [],
            },
            "new_products": [],
        },
        "rene",
    )
    yield database
    database.close()


def save_meal(
    database: Database, key: str = "m", base_rev: int = 0, **values: Any
) -> dict[str, Any]:
    """Save a meal and return it."""
    meal = {
        "date": TODAY,
        "slot": "dinner",
        "recipe_id": "saus",
        "name": "Saus",
        "servings": 2,
        **values,
    }
    data = vol.Schema(SAVE_MEAL)({"key": key, "base_rev": base_rev, "meal": meal})
    saved: dict[str, Any] = database.planning.save_meal(data, "rene")["meals"][0]
    return saved


def save_weekly(database: Database, key: str, **values: Any) -> dict[str, Any]:
    """Save a weekly product and return the changes."""
    weekly = {"product_id": "melk", "quantity": "2 x 1 l", "count": 2, "size": 1000}
    data = vol.Schema(SAVE_WEEKLY)(
        {"key": key, "base_rev": 0, "weekly": {**weekly, **values}}
    )
    return database.planning.save_weekly(data, "rene")


def refused(code: str) -> Any:
    """Expect a refusal with this code."""
    return pytest.raises(RefusedError, check=lambda err: err.code == code)


def set_listed(database: Database, *meals: str, weekly: tuple[str, ...] = ()) -> Any:
    """Remember what went to the shopping list."""
    return database.planning.set_listed(
        {"date": TODAY, "meals": list(meals), "weekly": list(weekly)}, "rene"
    )


def test_plan_a_meal(database: Database) -> None:
    """A meal can be saved twice, changed, removed and restored."""
    meal = save_meal(database)
    assert save_meal(database) == meal
    assert database.planning.read()["meals"] == [meal]

    changed = save_meal(database, base_rev=meal["rev"], servings=3)
    assert changed["servings"] == 3
    with refused("conflict"):
        save_meal(database, base_rev=meal["rev"], servings=5)

    database.planning.set_meal_removed({"key": "m", "removed": True}, "rene")
    assert database.planning.read()["meals"] == []
    database.planning.set_meal_removed({"key": "m", "removed": False}, "rene")
    assert len(database.planning.read()["meals"]) == 1


def test_unknown_recipe_is_refused(database: Database) -> None:
    """A meal without a recipe is fine, one with a missing recipe is not."""
    save_meal(database, recipe_id=None, name="Uit eten")
    with refused("not_found"):
        save_meal(database, "n", recipe_id="weg")


def test_meal_goes_to_the_list_once(database: Database) -> None:
    """Two phones that make the list together do not buy everything twice."""
    save_meal(database)
    save_meal(database, "n")
    [meal] = set_listed(database, "m")["meals"]
    assert meal["listed"]
    with refused("conflict"):
        set_listed(database, "n", "m")
    assert [row["listed"] for row in database.planning.read()["meals"]] == [True, False]

    meal = save_meal(database, base_rev=meal["rev"], servings=6)
    assert meal["listed"]
    meal = save_meal(database, base_rev=meal["rev"], recipe_id="soep")
    assert not meal["listed"]


def test_old_meals_are_not_sent(database: Database) -> None:
    """The phone does not need the meals of last year."""
    save_meal(database, date=(date.today() - timedelta(days=60)).isoformat())
    assert database.planning.read()["meals"] == []


def test_weekly_product(database: Database) -> None:
    """A product is there once, and its size is remembered."""
    changes = save_weekly(database, "w")
    [weekly], [product] = changes["weekly"], changes["products"]
    assert (weekly["count"], weekly["size"], weekly["listed_on"]) == (2, 1000, None)
    assert product["last_size"] == 1000
    with refused("name_taken"):
        save_weekly(database, "x")

    [weekly] = set_listed(database, weekly=("w",))["weekly"]
    assert weekly["listed_on"] == TODAY


def line(product_id: str, amount: float | None = 1) -> dict[str, Any]:
    """Return an ingredient of a meal."""
    unit = "" if amount is None else "stuks"
    return {
        "product_id": product_id,
        "amount": amount,
        "unit": unit,
        "note": "",
        "optional": False,
    }


def test_meal_with_its_own_products(database: Database) -> None:
    """A meal without a recipe can need products, also new ones."""
    new = {"id": "new", "name": "Rollade", "unit": "stuks"}
    data = {
        "key": "m",
        "base_rev": 0,
        "meal": {
            "date": TODAY,
            "slot": "dinner",
            "recipe_id": None,
            "name": "Rollade",
            "servings": 2,
            "ingredients": [line("new"), line("melk", None)],
        },
        "new_products": [{**new, "units": [], "aliases": [], "substitutes": []}],
    }
    data = vol.Schema(SAVE_MEAL)(data)
    changes = database.planning.save_meal(data, "rene")
    [meal] = changes["meals"]
    assert [row["id"] for row in changes["products"]] == ["new"]
    assert meal["ingredients"] == data["meal"]["ingredients"]
    # Sending it again changes nothing.
    assert database.planning.save_meal(data, "rene")["meals"] == [meal]
    assert database.planning.read()["meals"] == [meal]

    removal = {"key": "new", "removed": True}
    with refused("in_use"):
        database.cookbook.set_product_removed(removal, "rene")

    # The amount does not matter for the list, another product does.
    [meal] = set_listed(database, "m")["meals"]
    values = {"recipe_id": None, "name": "Rollade"}
    lines = [line("new", 2), line("melk", None)]
    meal = save_meal(database, base_rev=meal["rev"], ingredients=lines, **values)
    assert meal["listed"]
    # An app that does not know this field leaves it as it is.
    meal = save_meal(database, base_rev=meal["rev"], **{**values, "name": "Anders"})
    assert (meal["listed"], meal["ingredients"]) == (True, lines)
    meal = save_meal(
        database, base_rev=meal["rev"], ingredients=[line("new")], **values
    )
    assert not meal["listed"]

    # What was removed together with the meal comes back with it.
    database.planning.set_meal_removed({"key": "m", "removed": True}, "rene")
    database.cookbook.set_product_removed(removal, "rene")
    restored = database.planning.set_meal_removed(
        {"key": "m", "removed": False}, "rene"
    )
    assert [row["removed"] for row in restored["products"]] == [False]

    # A recipe has its own ingredients.
    [meal] = restored["meals"]
    assert save_meal(database, base_rev=meal["rev"])["ingredients"] == []


def test_sauce_with_a_meal(database: Database) -> None:
    """A sauce belongs to the meal, and brings products that are not on the list."""
    meal = save_meal(database)
    assert meal["sauces"] == []
    set_listed(database, "m")
    [listed] = database.planning.read()["meals"]
    changed = save_meal(database, base_rev=listed["rev"], sauces=["soep"])
    assert (changed["sauces"], changed["listed"]) == (["soep"], False)
    # An older app leaves it as it is.
    older = save_meal(database, base_rev=changed["rev"], servings=7)
    assert older["sauces"] == ["soep"]
    with refused("not_found"):
        save_meal(database, base_rev=older["rev"], sauces=["weg"])
    # A sauce that was removed does not get in the way of another change.
    database.cookbook.set_recipe_removed({"key": "soep", "removed": True}, "rene")
    again = save_meal(database, base_rev=older["rev"], servings=3, sauces=["soep"])
    assert again["servings"] == 3


def test_leftovers_as_a_meal(database: Database) -> None:
    """A meal can be what is left of another one."""
    values = {"recipe_id": None, "name": "Tomatensoep"}
    meal = save_meal(database, leftover=True, **values)
    assert meal["leftover"]
    # An older app leaves it as it is, until it becomes something else.
    meal = save_meal(database, base_rev=meal["rev"], **{**values, "servings": 1})
    assert meal["leftover"]
    meal = save_meal(database, base_rev=meal["rev"], **{**values, "name": "Uit eten"})
    assert not meal["leftover"]
    meal = save_meal(database, base_rev=meal["rev"], leftover=True)
    assert (meal["recipe_id"], meal["leftover"]) == ("saus", False)
