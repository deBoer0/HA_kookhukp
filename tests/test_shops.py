"""Tests for the shops by which the shopping list is divided."""

from collections.abc import Iterator
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest

from custom_components.kookhulp.database import Database
from custom_components.kookhulp.validation import RefusedError


@pytest.fixture
def database(tmp_path: Path) -> Iterator[Database]:
    """Return an open database with one product."""
    database = Database(tmp_path / "kookhulp.db")
    database.open()
    save_product(database, "kaas", 0)
    yield database
    database.close()


def save_product(
    database: Database, key: str, base_rev: int, **values: Any
) -> dict[str, Any]:
    """Save a product and return it."""
    fields = {"name": key, "unit": "g", "units": [], "aliases": [], "substitutes": []}
    data = {"key": key, "base_rev": base_rev, "new_products": []}
    changes = database.cookbook.save_product(
        {**data, "product": {**fields, **values}}, "rene"
    )
    [product] = changes["products"]
    return product


def do(database: Database, op_type: str, key: str, **values: Any) -> dict[str, Any]:
    """Apply one op and return what changed."""
    op = {"op_id": uuid4().hex, "type": op_type, "id": key, **values}
    changes, rejected = database.apply_shopping_ops([op], "rene")
    assert rejected == []
    return changes


def save(database: Database, key: str, name: str, base_rev: int = 0) -> dict[str, Any]:
    """Save a shop and return it."""
    data = {"key": key, "base_rev": base_rev, "shop": {"name": name}}
    [shop] = database.shops.save(data, "rene")["shops"]
    return shop


def names(database: Database) -> list[str]:
    """Return the names of the shops, in order."""
    return [shop["name"] for shop in database.shops.read()["shops"]]


def test_shop_of_a_product(database: Database) -> None:
    """The choice is there again the next time."""
    do(database, "add", "a", name="kaas", product_id="kaas")
    changes = do(database, "shop", "a", product_id="kaas", shop_id="kaasboer")
    [product] = changes["products"]
    assert product["shop_id"] == "kaasboer"
    # An older app does not send the shop, which then stays.
    product = save_product(database, "kaas", product["rev"], name="Oude kaas")
    assert product["shop_id"] == "kaasboer"
    product = save_product(database, "kaas", product["rev"], shop_id=None)
    assert product["shop_id"] is None
    with pytest.raises(RefusedError):
        save_product(database, "kaas", product["rev"], shop_id="nergens")


def test_shop_of_something_else(database: Database) -> None:
    """What is not a product is recognized by its name."""
    do(database, "add", "a", name="Servetten")
    [item] = do(database, "shop", "a", shop_id="supermarkt")["items"]
    assert item["shop_id"] == "supermarkt"
    [item] = do(database, "add", "b", name="servetten")["items"]
    assert item["shop_id"] == "supermarkt"
    # Also when it becomes a product.
    assert save_product(database, "Servetten", 0)["shop_id"] == "supermarkt"


def test_unknown_shop(database: Database) -> None:
    """The item stays, without a shop."""
    do(database, "add", "a", name="Servetten")
    [item] = do(database, "shop", "a", shop_id="nergens")["items"]
    assert item["shop_id"] is None


def test_change_the_shops(database: Database) -> None:
    """Shops can be added and renamed, but not twice with the same name."""
    assert names(database) == [
        "Supermarkt",
        "Slager",
        "Groenteboer",
        "Notenkraam",
        "Kaasboer",
        "Poelier",
    ]
    shop = save(database, "x", "Bakker")
    assert names(database)[-1] == "Bakker"
    # A resend after a lost answer.
    assert save(database, "x", "Bakker") == shop
    shop = save(database, "x", "Warme bakker", shop["rev"])
    assert names(database)[-1] == "Warme bakker"
    with pytest.raises(RefusedError, match="called slager"):
        save(database, "x", "slager", shop["rev"])
    with pytest.raises(RefusedError, match="Someone else"):
        save(database, "x", "Banketbakker", 0)


def test_remove_a_shop(database: Database) -> None:
    """What belonged to it stays, and is right again when the shop comes back."""
    do(database, "add", "a", name="kaas", product_id="kaas")
    do(database, "shop", "a", product_id="kaas", shop_id="kaasboer")
    [shop] = database.shops.set_removed({"key": "kaasboer", "removed": True}, "rene")[
        "shops"
    ]
    assert shop["removed"]
    assert "Kaasboer" not in names(database)
    assert [item["name"] for item in database.shopping_items()] == ["kaas"]

    assert save(database, "new", "kaasboer")["id"] == "kaasboer"
    assert names(database)[4] == "kaasboer"
    [product] = database.cookbook.products(["kaas"])
    assert product["shop_id"] == "kaasboer"


def test_update_from_before_there_were_shops(database: Database) -> None:
    """Nothing gets lost, and nothing has a shop yet."""
    do(database, "add", "a", name="kaas", product_id="kaas")
    database.conn.executescript(
        "ALTER TABLE product DROP COLUMN shop_position;"
        "ALTER TABLE shopping_item DROP COLUMN shop_position;"
        "ALTER TABLE product DROP COLUMN shop_id;"
        "ALTER TABLE shopping_item DROP COLUMN shop_id;"
        "DROP TABLE shop; DROP TABLE barcode;"
        "ALTER TABLE stock_lot DROP COLUMN variety; PRAGMA user_version = 12;"
    )
    database.close()
    database.open()
    [item] = database.shopping_items()
    assert (item["name"], item["shop_id"]) == ("kaas", None)
    assert len(names(database)) == 6
    assert database.conn.execute("PRAGMA foreign_key_check").fetchall() == []


def test_order_in_a_shop(database: Database) -> None:
    """The order is there again the next time, for products and other things."""
    do(database, "add", "a", name="kaas", product_id="kaas")
    do(database, "add", "b", name="Servetten")
    do(database, "shop", "b", shop_id="supermarkt")
    op = {
        "op_id": "drag",
        "type": "shop",
        "id": "a",
        "product_id": "kaas",
        "shop_id": "supermarkt",
        "position": 2,
        "others": [{"id": "b", "position": 1}],
    }
    changes, rejected = database.apply_shopping_ops([op], "rene")
    assert rejected == []
    assert changes["products"][0]["shop_position"] == 2
    positions = {item["id"]: item["shop_position"] for item in changes["items"]}
    assert positions == {"a": None, "b": 1}
    # The phone gets all of it again if it missed the answer.
    assert database.apply_shopping_ops([op], "rene")[0] == changes

    [item] = do(database, "add", "c", name="servetten")["items"]
    assert (item["shop_id"], item["shop_position"]) == ("supermarkt", 1)
    product = save_product(database, "Servetten", 0)
    assert (product["shop_id"], product["shop_position"]) == ("supermarkt", 1)


def test_place_belongs_to_the_shop(database: Database) -> None:
    """It stays when the same shop is chosen again, and is gone in another one."""
    do(database, "add", "a", name="kaas", product_id="kaas")

    def choose(shop_id: str, **values: Any) -> float | None:
        changes = do(
            database, "shop", "a", product_id="kaas", shop_id=shop_id, **values
        )
        position: float | None = changes["products"][0]["shop_position"]
        return position

    assert choose("kaasboer", position=1.5) == 1.5
    assert choose("kaasboer") == 1.5
    assert choose("slager") is None
    assert choose("slager", position=4) == 4
    [product] = database.cookbook.products(["kaas"])
    product = save_product(database, "kaas", product["rev"], shop_id="slager", unit="g")
    assert product["shop_position"] == 4
    product = save_product(database, "kaas", product["rev"], shop_id="kaasboer")
    assert product["shop_position"] is None

    # Someone else moved it to another shop before this arrived.
    do(database, "add", "b", name="Worst")
    others = [{"id": "a", "product_id": "kaas", "position": 7}]
    do(database, "shop", "b", shop_id="slager", position=8, others=others)
    [product] = database.cookbook.products(["kaas"])
    assert product["shop_position"] is None
