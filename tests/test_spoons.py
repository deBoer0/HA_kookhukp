"""Tests for the weight of a teaspoon."""

from pathlib import Path

import pytest

from custom_components.kookhulp.database import Database
from custom_components.kookhulp.spoons import teaspoon_of
from tests.test_cookbook import ingredient, product, recipe


@pytest.mark.parametrize(
    ("name", "grams"),
    [
        ("Kaneel", 2.6),
        ("Paprikapoeder (gerookt)", 2.5),
        ("knoflookpoeder", 3.1),
        ("Gemalen komijn", 2.1),
        ("Tarwebloem", 2.7),
        ("Bloemkool", None),
        ("Zonnebloemolie", None),
        ("Tonijn met peper", None),
        ("Paprika", None),
        ("Sojasaus", None),
        ("Water", None),
    ],
)
def test_estimate(name: str, grams: float | None) -> None:
    """A name can have more words, and be the end of one."""
    assert teaspoon_of(name) == grams


@pytest.fixture
def database(tmp_path: Path) -> Database:
    """Return an open database."""
    database = Database(tmp_path / "kookhulp.db")
    database.open()
    return database


def test_new_spice(database: Database) -> None:
    """A spice from a recipe with teaspoons is a product in grams."""
    data = recipe(new={"k": "Kaneel", "o": "Olijfolie"})
    for row in data["new_products"]:
        row["unit"] = "ml"
    saved = database.cookbook.save_recipe(data, None)["products"]
    assert {row["id"]: (row["unit"], row["teaspoon"]) for row in saved} == {
        "k": ("g", 2.6),
        "o": ("ml", None),
    }


def test_own_weight(database: Database) -> None:
    """The user knows better, and an empty field is an estimate again."""
    save = database.cookbook.save_product
    [row] = save(product("k", "Kaneel", unit="g", teaspoon=3), None)["products"]
    assert row["teaspoon"] == 3
    empty = product("k", "Kaneel", row["rev"], unit="g", teaspoon=None)
    [row] = save(empty, None)["products"]
    assert row["teaspoon"] == 2.6
    # Sending it again is not a conflict.
    assert save(empty, None)["products"] == [row]
    # An app that does not know this field leaves it as it is.
    [row] = save(product("k", "Kaneel", row["rev"], unit="g", teaspoon=4), None)[
        "products"
    ]
    [row] = save(product("k", "Kaneel", row["rev"], unit="g", units=[]), None)[
        "products"
    ]
    assert row["teaspoon"] == 4


def test_update_corrects_spices(
    database: Database,
) -> None:
    """Spices that were counted in milliliters get grams, if nothing uses that."""
    save = database.cookbook.save_product
    save(product("kaneel", "Kaneel", unit="ml"), None)
    save(product("olie", "Olijfolie", unit="ml"), None)
    save(product("zout", "Zout", unit="g"), None)
    save(
        product("honing", "Honing", unit="ml", units=[{"name": "", "amount": 250}]),
        None,
    )
    save(product("tijm", "Tijm"), None)
    save(product("dille", "Dille"), None)
    lines = [
        ingredient("tijm", unit="tl"),
        ingredient("dille", unit="tl"),
        ingredient("dille", unit="takje"),
    ]
    database.cookbook.save_recipe(recipe(ingredients=lines), None)
    database.conn.executescript(
        "ALTER TABLE product DROP COLUMN shop_position;"
        "ALTER TABLE shopping_item DROP COLUMN shop_position;"
        "ALTER TABLE product DROP COLUMN shop_id;"
        "ALTER TABLE shopping_item DROP COLUMN shop_id; DROP TABLE shop;"
        "ALTER TABLE product DROP COLUMN teaspoon;"
        "ALTER TABLE product DROP COLUMN opened_days;"
        "ALTER TABLE recipe DROP COLUMN variant_of;"
        "ALTER TABLE recipe DROP COLUMN kinds;"
        "ALTER TABLE recipe DROP COLUMN sauces;"
        "ALTER TABLE meal DROP COLUMN sauces;"
        "ALTER TABLE meal DROP COLUMN leftover;"
        "ALTER TABLE meal DROP COLUMN ingredients; DROP TABLE barcode;"
        "PRAGMA user_version = 5;"
    )
    database.close()
    database.open()
    assert {
        row["id"]: (row["unit"], row["teaspoon"])
        for row in database.cookbook.read()["products"]
    } == {
        "kaneel": ("g", 2.6),
        "olie": ("ml", None),
        "zout": ("g", 6),
        "honing": ("ml", None),
        "tijm": ("g", 1.2),
        "dille": ("stuks", None),
    }
