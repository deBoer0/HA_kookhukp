"""Tests for the barcodes of products."""

from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest

from custom_components.kookhulp.database import Database

PASTA = "8076800195057"


@pytest.fixture
def database(tmp_path: Path) -> Iterator[Database]:
    """Return a database with two products."""
    database = Database(tmp_path / "test.db")
    database.open()
    for key in ("penne", "rijst"):
        product = {"name": key, "unit": "g", "units": [], "aliases": []}
        database.cookbook.save_product(
            {
                "key": key,
                "base_rev": 0,
                "product": {**product, "substitutes": []},
                "new_products": [],
            },
            None,
        )
    yield database
    database.close()


def choose(
    database: Database, op_id: str, product_id: str | None, **values: Any
) -> tuple[list[dict[str, Any]], list[str]]:
    """Say what is behind the code, and return what the phones get."""
    op = {"op_id": op_id, "type": "barcode", "id": PASTA, "product_id": product_id}
    changes, rejected = database.apply_shopping_ops([{**op, **values}], "rene")
    return changes["barcodes"], rejected


def test_choose(database: Database) -> None:
    """A code can move to another product, and sending it twice does no harm."""
    [first], _ = choose(database, "1", "penne", size=500)
    assert (first["id"], first["product_id"], first["size"]) == (PASTA, "penne", 500)
    [second], _ = choose(database, "2", "rijst", size=400)
    assert second["rev"] > first["rev"]
    assert choose(database, "1", "penne", size=500)[0] == [second]
    assert database.barcodes.read() == {"barcodes": [second]}

    [gone], _ = choose(database, "3", None)
    assert gone["removed"]
    assert database.barcodes.read() == {"barcodes": []}


def test_product_that_does_not_exist(database: Database) -> None:
    """Nothing is saved, but the phone does not have to keep trying either."""
    assert choose(database, "1", "onbekend") == ([], [])
    assert database.barcodes.read() == {"barcodes": []}


@pytest.mark.parametrize(
    "code", ["123", "80768001950570", "807680019505a", f"{PASTA}\n"]
)
def test_refuse_what_is_no_code(database: Database, code: str) -> None:
    """Only whole codes of 8 or 13 digits."""
    assert choose(database, "1", "penne", id=code) == ([], ["1"])


def test_variety(database: Database) -> None:
    """Every pack knows which kind it is, also the part that moves somewhere else."""
    [row], _ = choose(database, "1", "penne", size=500, variety=" Rigate ")
    assert row["variety"] == "Rigate"
    lot = {"id": "a", "product_id": "penne", "size": 500, "amount": 1000}
    ops = [
        {"type": "stock_add", **lot, "place": "pantry", "variety": "Rigate"},
        {
            **{"type": "stock_move", "id": "a", "new_id": "b"},
            **{"amount": 500, "place": "fridge"},
        },
        {"type": "stock_edit", "id": "a", "variety": None},
    ]
    numbered = [{"op_id": f"v{number}", **op} for number, op in enumerate(ops)]
    assert database.apply_shopping_ops(numbered, "rene")[1] == []
    varieties = {row["id"]: row["variety"] for row in database.stock.read()}
    assert varieties == {"a": None, "b": "Rigate"}
