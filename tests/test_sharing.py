"""Tests for recipes from a file of someone else."""

from collections.abc import Iterator
import json
from pathlib import Path
from typing import Any

import pytest
import voluptuous as vol

from custom_components.kookhulp.database import Database
from custom_components.kookhulp.sharing import IMPORT_RECIPES, import_recipes
from custom_components.kookhulp.validation import RefusedError

# The app makes exactly this file: frontend/src/share.test.ts.
SHARED = json.loads((Path(__file__).parent / "shared_recipes.json").read_text())


@pytest.fixture
def database(tmp_path: Path) -> Iterator[Database]:
    """Return an empty database."""
    database = Database(tmp_path / "test.db")
    database.open()
    yield database
    database.close()


def add(database: Database, **changes: Any) -> dict[str, Any]:
    """Import the file, with some changes."""
    data = {key: SHARED[key] for key in ("recipes", "products")} | changes
    data = vol.Schema(IMPORT_RECIPES)(json.loads(json.dumps(data)))
    return import_recipes(database, data, "rene")


def by_name(rows: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """Return the rows by name."""
    return {row["name"]: row for row in rows}


def test_everything_is_new(database: Database) -> None:
    """The recipes belong together in the same way as before, under other ids."""
    changes = add(database)
    recipes, products = by_name(changes["recipes"]), by_name(changes["products"])
    assert by_name(database.cookbook.read()["recipes"]) == recipes
    assert by_name(database.cookbook.read()["products"]) == products
    main, sauce = recipes["Pasta bolognese"], recipes["Tomatensaus"]
    assert main["id"] != "bolognese"
    assert main["sauces"] == [recipes["Pesto"]["id"]]
    assert [line["product_id"] for line in main["ingredients"]] == [
        products["Pasta"]["id"],
        None,
    ]
    assert main["ingredients"][1]["part_id"] == sauce["id"]
    assert (main["source"], main["minutes"], main["added_by"]) == ("Oma", 30, "rene")
    assert products["Pasta"]["aliases"] == ["spaghetti"]
    assert products["Pasta"]["units"] == [{"name": "pak", "amount": 500}]
    assert products["Pasta"]["opened_days"] == 90
    assert products["Ui"]["substitutes"] == [products["Rode ui"]["id"]]


def test_a_second_time(database: Database) -> None:
    """Nothing changes."""
    add(database)
    before = database.cookbook.read()
    assert add(database) == {"products": [], "recipes": []}
    assert database.cookbook.read() == before


def test_what_is_here_stays(database: Database) -> None:
    """Our own recipe and products are used, and do not change."""
    for key, name in (("x", "spaghetti"), ("y", "Uien")):
        product = {"name": name, "unit": "g", "units": []}
        names: dict[str, Any] = {"aliases": [], "substitutes": []}
        data = {"key": key, "base_rev": 0, "product": {**product, **names}}
        database.cookbook.save_product({**data, "new_products": []}, None)
    own = {"name": "TOMATENSAUS", "servings": 1, "minutes": None, "method": "Eigen"}
    own |= {"source": "", "ingredients": []}
    database.cookbook.save_recipe(
        {"key": "t", "base_rev": 0, "recipe": own, "new_products": []}, None
    )
    before = database.cookbook.read()
    changes = add(database)
    assert by_name(changes["recipes"]).keys() == {"Pasta bolognese", "Pesto"}
    # Nobody needs an onion now that our own sauce is used.
    assert changes["products"] == []
    main = by_name(changes["recipes"])["Pasta bolognese"]
    assert main["ingredients"][0]["product_id"] == "x"
    assert main["ingredients"][1]["part_id"] == "t"
    after = database.cookbook.read()
    assert after["products"] == before["products"]
    assert by_name(after["recipes"])["TOMATENSAUS"] == before["recipes"][0]


def test_variants(database: Database) -> None:
    """A variant comes along, but does not become a variant of a variant."""
    main, variant = SHARED["recipes"][2], {**SHARED["recipes"][2], "id": "v"}
    variant |= {"name": "Rode pesto", "variant_of": "pesto"}
    # The main recipe is further on in the file.
    found = by_name(add(database, recipes=[variant, main])["recipes"])
    assert found["Rode pesto"]["variant_of"] == found["Pesto"]["id"]
    another = {**variant, "id": "w", "name": "Groene pesto", "variant_of": "v"}
    [row] = add(database, recipes=[main, variant, another])["recipes"]
    assert row["variant_of"] is None


@pytest.mark.parametrize(
    "change", [{"part_id": "bolognese"}, {"part_id": "weg"}, {"product_id": "weg"}]
)
def test_a_wrong_file(database: Database, change: dict[str, str]) -> None:
    """All or nothing."""
    line = {**SHARED["recipes"][1]["ingredients"][0], "product_id": None, **change}
    sauce = {**SHARED["recipes"][1], "ingredients": [line]}
    recipes = [SHARED["recipes"][0], sauce, SHARED["recipes"][2]]
    with pytest.raises(RefusedError) as err:
        add(database, recipes=recipes)
    assert err.value.code == "invalid_file"
    assert database.cookbook.read() == {"products": [], "recipes": []}
