"""Tests for moving sauces out of the meals."""

from pathlib import Path

import pytest

from custom_components.kookhulp.database import Database
from custom_components.kookhulp.sauces import is_sauce
from tests.test_cookbook import recipe


@pytest.mark.parametrize(
    "name",
    [
        "Knoflooksaus",
        "Honing-mosterdsaus",
        "honing mosterdsaus",
        "Kaassaus ",
        "Pasta saus",
        "Romige champignonsaus",
        "Tomatensaus met basilicum",
        "Saus voor noodles",
        "Kruidenboter italiaans",
        "Italiaanse kruidenboter",
        "Basis ragout",
    ],
)
def test_sauce(name: str) -> None:
    """The name is that of the sauce itself."""
    assert is_sauce(name)


@pytest.mark.parametrize(
    "name",
    [
        "Orzo met kabeljauw en bieslooksaus",
        "Kip pindasaus",
        "Biefstuk met kruidenboter",
        "Pasta bolognese",
        "Koolsalade",
        "Sausijzenbroodjes",
    ],
)
def test_dish(name: str) -> None:
    """A dish with a sauce is still a meal."""
    assert not is_sauce(name)


def test_update_moves_sauces(tmp_path: Path) -> None:
    """Only sauces that were still for dinner are moved."""
    database = Database(tmp_path / "kookhulp.db")
    database.open()
    for key, name, kinds in (
        ("kaas", "Kaassaus", ["dinner"]),
        ("orzo", "Orzo met bieslooksaus", ["dinner"]),
        ("choco", "Chocoladesaus", ["dessert"]),
    ):
        database.cookbook.save_recipe(recipe(key, name=name, kinds=kinds), None)
    database.conn.executescript(
        "ALTER TABLE product DROP COLUMN shop_position;"
        "ALTER TABLE shopping_item DROP COLUMN shop_position;"
        "ALTER TABLE product DROP COLUMN shop_id;"
        "ALTER TABLE shopping_item DROP COLUMN shop_id; DROP TABLE shop;"
        "ALTER TABLE recipe DROP COLUMN sauces;"
        "ALTER TABLE meal DROP COLUMN leftover;"
        "ALTER TABLE meal DROP COLUMN sauces; DROP TABLE barcode;"
        "ALTER TABLE stock_lot DROP COLUMN variety;"
        "PRAGMA user_version = 10;"
    )
    database.close()
    database.open()
    kinds = {row["id"]: row["kinds"] for row in database.cookbook.read()["recipes"]}
    assert kinds == {"kaas": ["sauce"], "orzo": ["dinner"], "choco": ["dessert"]}
    database.close()
