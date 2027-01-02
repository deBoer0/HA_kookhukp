"""Tests for what is in the house."""

from collections.abc import Iterator
from datetime import date, timedelta
from itertools import count
from pathlib import Path
from typing import Any

import pytest

from custom_components.kookhulp.database import Database
from custom_components.kookhulp.validation import RefusedError

TODAY = date.today().isoformat()
_NUMBERS = count()


def save_product(database: Database, key: str, **values: Any) -> dict[str, Any]:
    """Save a product and return it."""
    known = database.cookbook._product(key)
    product = {"name": key, "unit": "g", "units": [], "aliases": [], "substitutes": []}
    data = {
        "key": key,
        "base_rev": known["rev"] if known else 0,
        "product": {**product, **values},
        "new_products": [],
    }
    saved: dict[str, Any] = database.cookbook.save_product(data, "rene")["products"][-1]
    return saved


@pytest.fixture
def database(tmp_path: Path) -> Iterator[Database]:
    """Return a database with peanut butter and a planned meal."""
    database = Database(tmp_path / "kookhulp.db")
    database.open()
    save_product(database, "pindakaas", units=[{"name": "", "amount": 350}])
    meal = {
        "date": TODAY,
        "slot": "dinner",
        "recipe_id": None,
        "name": "Saus",
        "servings": 2,
    }
    database.planning.save_meal({"key": "m", "base_rev": 0, "meal": meal}, "rene")
    yield database
    database.close()


def do(database: Database, op_type: str, **values: Any) -> Any:
    """Apply a change and return everything that changed."""
    op = {"op_id": f"op{next(_NUMBERS)}", "type": op_type, **values}
    changes, rejected = database.apply_shopping_ops([op], "rene")
    assert rejected == []
    return changes


def add(database: Database, key: str = "a", **values: Any) -> dict[str, Any]:
    """Put something in the house and return it."""
    lot = {"product_id": "pindakaas", "size": 350, "amount": 700, "place": "pantry"}
    [added] = do(database, "stock_add", id=key, **{**lot, **values})["stock"]
    result: dict[str, Any] = added
    return result


def change(database: Database, amount: float, **values: Any) -> tuple[float, bool]:
    """Take or add something, and return what is left and if a pack is open."""
    [lot] = do(database, "stock_change", id="a", amount=amount, **values)["stock"]
    return lot["amount"], lot["opened"]


def names(database: Database) -> list[tuple[str, str]]:
    """Return the shopping list."""
    return [(item["name"], item["quantity"]) for item in database.shopping_items()]


def test_packs_open_and_run_out(database: Database) -> None:
    """Which pack is open follows from what is taken."""
    assert not add(database)["opened"]
    assert change(database, -200) == (500, True)
    assert change(database, -150) == (350, False)
    assert change(database, 0, opened=True) == (350, True)
    assert change(database, 350) == (700, True)
    assert change(database, -100) == (600, True)
    assert change(database, 100) == (700, False)
    assert change(database, -9999) == (0, False)
    assert database.stock.read() == []
    assert change(database, 200) == (200, True)
    assert len(database.stock.read()) == 1


def test_two_phones_take_something(database: Database) -> None:
    """Both changes count, but a change that is sent twice counts once."""
    add(database)
    op = {"op_id": "x", "type": "stock_change", "id": "a", "amount": -100}
    for _ in range(2):
        [lot] = database.apply_shopping_ops([op], "rene")[0]["stock"]
    assert lot["amount"] == 600
    assert change(database, -100) == (500, True)


def test_groceries_are_put_away_once(database: Database) -> None:
    """Both phones can press the button, and the place is remembered."""
    do(database, "add", id="i", name="pindakaas", quantity="", product_id="pindakaas")
    lot = {"product_id": "pindakaas", "size": 600, "amount": 600, "place": "fridge"}
    changes = do(database, "stock_add", id="a", item_id="i", **lot)
    assert changes["items"][0]["removed"]
    assert changes["products"][0]["last_place"] == "fridge"
    assert changes["products"][0]["last_size"] == 600
    assert do(database, "stock_add", id="b", item_id="i", **lot)["stock"] == []
    assert len(database.stock.read()) == 1


def test_part_comes_out_of_the_freezer(database: Database) -> None:
    """The rest stays, and we know since when the part is thawed."""
    add(database, place="freezer", best_before="2027-06-01")
    changes = do(database, "stock_move", id="a", new_id="b", amount=350, place="fridge")
    [rest, part] = changes["stock"]
    assert (rest["amount"], rest["place"], rest["thawed_on"]) == (350, "freezer", None)
    assert (part["amount"], part["place"]) == (350, "fridge")
    assert (part["best_before"], part["thawed_on"]) == (None, TODAY)

    [rest] = do(
        database, "stock_move", id="a", new_id="c", amount=None, place="fridge"
    )["stock"]
    assert (rest["id"], rest["thawed_on"]) == ("a", TODAY)
    [rest] = do(database, "stock_edit", id="a", place="freezer")["stock"]
    assert rest["thawed_on"] is None


def test_meal_is_cooked_once(database: Database) -> None:
    """Both phones can press the button, and it can be undone."""
    add(database)
    add(database, "z", size=None, amount=None)
    takes = [{"id": "a", "amount": 200}, {"id": "z", "amount": None}]
    changes = do(database, "cook", id="m", cooked=True, takes=takes)
    assert changes["meals"][0]["cooked"]
    do(database, "cook", id="m", cooked=True, takes=takes)
    assert [lot["amount"] for lot in database.stock.read()] == [500]
    do(database, "cook", id="m", cooked=False, takes=takes)
    assert [lot["amount"] for lot in database.stock.read()] == [700, None]
    assert not database.planning.read()["meals"][0]["cooked"]


@pytest.mark.parametrize(
    ("rule", "steps"),
    [
        ({"reorder": "never"}, [False, False, False]),
        ({"reorder": "one"}, [False, True, True]),
        ({"reorder": "opened"}, [False, True, True]),
        ({"reorder": "minimum", "minimum": 400}, [False, True, True]),
        ({"reorder": "empty"}, [False, False, True]),
    ],
)
def test_goes_to_the_list_by_itself(
    database: Database, rule: dict[str, Any], steps: list[bool]
) -> None:
    """The user decides per product when that is."""
    units = [{"name": "", "amount": 350}]
    save_product(database, "pindakaas", units=units, **rule)
    add(database)
    for amount, listed in zip((-100, -260, -340), steps, strict=True):
        change(database, amount)
        assert names(database) == ([("pindakaas", "350 g")] if listed else [])


def test_one_pack_left(database: Database) -> None:
    """An open one and a closed one are two, wherever they are."""
    sizes = [{"name": "", "amount": 350}]
    save_product(database, "pindakaas", units=sizes, reorder="one")
    # The first of two that were bought is not a reason to buy more.
    add(database, "a", amount=350)
    add(database, "b", amount=350, place="fridge")
    do(database, "stock_change", id="b", amount=-200)
    assert names(database) == []
    do(database, "stock_change", id="b", amount=-150)
    assert names(database) == [("pindakaas", "350 g")]
    [item] = database.shopping_items()
    do(database, "remove", ids=[item["id"]])
    do(database, "stock_change", id="a", amount=-100)
    assert names(database) == []
    do(database, "stock_change", id="a", amount=-250)
    assert names(database) == [("pindakaas", "350 g")]


def test_one_piece_left(database: Database) -> None:
    """What is counted by the piece has no packs."""
    save_product(database, "pindakaas", unit="stuks", reorder="one")
    add(database, size=None, amount=3)
    change(database, -1)
    assert names(database) == []
    change(database, -1)
    assert [name for name, _ in names(database)] == ["pindakaas"]


def test_removed_from_the_list_stays_away(database: Database) -> None:
    """Someone who does not want a new one is not asked again and again."""
    save_product(
        database, "pindakaas", units=[{"name": "", "amount": 350}], reorder="opened"
    )
    add(database, amount=350)
    change(database, -100)
    [item] = database.shopping_items()
    do(database, "remove", ids=[item["id"]])
    change(database, -100)
    assert names(database) == []


def test_product_in_stock(database: Database) -> None:
    """It cannot go away or be counted differently, and an old app is no problem."""
    save_product(database, "pindakaas", thaw_hours=12, counted=False)
    assert save_product(database, "pindakaas", name="Pindakaas")["thaw_hours"] == 12
    add(database)
    with pytest.raises(RefusedError, check=lambda err: err.code == "unit_in_use"):
        save_product(database, "pindakaas", unit="stuks")
    with pytest.raises(RefusedError, check=lambda err: err.code == "in_use"):
        database.cookbook.set_product_removed(
            {"key": "pindakaas", "removed": True}, "rene"
        )


def test_goes_on_the_list_by_the_bulb(database: Database) -> None:
    """A pack with a name is written with that name."""
    save_product(
        database,
        "knoflook",
        unit="stuks",
        units=[{"name": "bol", "amount": 8}],
        reorder="opened",
    )
    add(database, product_id="knoflook", size=8, amount=8)
    change(database, -1)
    [item] = database.shopping_items()
    assert (item["quantity"], item["count"], item["size"]) == ("1 bol", 1, 8)


def test_leftovers(database: Database) -> None:
    """They have a name instead of a product, and do not end up on the list."""
    soup = {"product_id": None, "name": "Tomatensoep", "size": None, "amount": 3}
    [lot] = do(database, "stock_add", id="s", place="fridge", **soup)["stock"]
    assert (lot["name"], lot["amount"], lot["opened"]) == ("Tomatensoep", 3, False)
    [lot] = do(database, "stock_change", id="s", amount=-1)["stock"]
    assert (lot["amount"], lot["opened"]) == (2, False)
    move = {"amount": 1, "place": "freezer", "best_before": None}
    left, frozen = do(database, "stock_move", id="s", new_id="t", **move)["stock"]
    assert (left["amount"], frozen["amount"], frozen["name"]) == (1, 1, "Tomatensoep")
    do(database, "stock_change", id="s", amount=-1)
    assert [row["id"] for row in database.stock.read()] == ["t"]
    assert database.shopping_items() == []
    # Neither a product nor a name.
    assert (
        do(database, "stock_add", id="x", place="fridge", **{**soup, "name": None})[
            "stock"
        ]
        == []
    )


def test_since_when_a_pack_is_open(database: Database) -> None:
    """The day belongs to the pack that is open now."""

    def opened_on() -> str | None:
        [lot] = database.stock.lots(["a"])
        day: str | None = lot["opened_on"]
        return day

    old = (date.today() - timedelta(days=5)).isoformat()
    add(database)
    assert opened_on() is None
    change(database, -100)
    assert opened_on() == TODAY
    do(database, "stock_edit", id="a", opened_on=old)
    change(database, -100)
    assert opened_on() == old
    # This finishes that pack and opens the next one.
    change(database, -200)
    assert opened_on() == TODAY
    do(database, "stock_edit", id="a", opened_on=old)
    [lot] = do(database, "stock_change", id="a", amount=-300)["stock"]
    assert lot["removed"]
    change(database, 300, opened=True)
    assert opened_on() == old
    change(database, 50, opened=False)
    assert opened_on() is None


def test_open_pack_goes_to_the_refrigerator(database: Database) -> None:
    """The closed ones stay in the cupboard, also if the open one is still full."""
    for key, amount in (("a", 600), ("b", 700)):
        add(database, key, amount=amount, opened=True)
        move = {"amount": amount - 350, "place": "fridge", "best_before": None}
        stays, moved = do(database, "stock_move", id=key, new_id=f"{key}2", **move)[
            "stock"
        ]
        assert (stays["amount"], stays["opened"], stays["opened_on"]) == (
            350,
            False,
            None,
        )
        assert (moved["amount"], moved["opened"], moved["opened_on"]) == (
            amount - 350,
            True,
            TODAY,
        )


def test_update_keeps_the_stock(database: Database) -> None:
    """The table is made again for leftovers, and nothing gets lost."""
    add(database)
    change(database, -100)
    database.conn.executescript(
        "ALTER TABLE product DROP COLUMN shop_position;"
        "ALTER TABLE shopping_item DROP COLUMN shop_position;"
        "ALTER TABLE product DROP COLUMN shop_id;"
        "ALTER TABLE shopping_item DROP COLUMN shop_id; DROP TABLE shop;"
        "ALTER TABLE product DROP COLUMN opened_days;"
        "ALTER TABLE meal DROP COLUMN sauces;"
        "ALTER TABLE meal DROP COLUMN leftover;"
        "ALTER TABLE recipe DROP COLUMN sauces;"
        "ALTER TABLE stock_lot DROP COLUMN name;"
        "ALTER TABLE stock_lot DROP COLUMN opened_on; DROP TABLE barcode;"
        "ALTER TABLE stock_lot DROP COLUMN variety;"
        "PRAGMA user_version = 9;"
    )
    database.close()
    database.open()
    [lot] = database.stock.read()
    assert (lot["amount"], lot["opened"], lot["opened_on"]) == (600, True, None)
    assert change(database, -100) == (500, True)
    assert database.conn.execute("PRAGMA foreign_key_check").fetchall() == []
