"""Tests for the database."""

from collections.abc import Iterator
from pathlib import Path
import sqlite3
from typing import Any

import pytest

from custom_components.kookhulp.database import Database

VERSION_1 = """
CREATE TABLE shopping_item (id TEXT PRIMARY KEY, name TEXT NOT NULL,
    quantity TEXT NOT NULL DEFAULT '', added_by TEXT, added_at REAL NOT NULL,
    checked_by TEXT, checked_at REAL, removed_at REAL, rev INTEGER NOT NULL);
CREATE TABLE applied_op (op_id TEXT PRIMARY KEY, item_ids TEXT NOT NULL);
CREATE TABLE meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
INSERT INTO meta VALUES ('rev', 7);
INSERT INTO shopping_item (id, name, added_at, rev) VALUES ('a', 'Melk', 1, 7);
PRAGMA user_version = 1;
"""


@pytest.fixture
def path(tmp_path: Path) -> Path:
    """Return where the database goes."""
    return tmp_path / "kookhulp" / "kookhulp.db"


@pytest.fixture
def database(path: Path) -> Iterator[Database]:
    """Return an open, empty database."""
    database = Database(path)
    database.open()
    yield database
    database.close()


def add(op_id: str, item_id: str, name: str, quantity: str = "") -> dict[str, Any]:
    """Return an op that adds an item."""
    return {
        "op_id": op_id,
        "type": "add",
        "id": item_id,
        "name": name,
        "quantity": quantity,
    }


def names(database: Database) -> list[str]:
    """Return the names on the list."""
    return [item["name"] for item in database.shopping_items()]


def test_life_of_an_item(database: Database) -> None:
    """An item can be added, edited, checked, removed and restored."""
    items, rejected = database.apply_shopping_ops([add("1", "a", " Melk ")], "rene")
    assert rejected == []
    assert items == database.shopping_items()
    assert items[0]["name"] == "Melk"
    assert items[0]["added_by"] == "rene"
    assert not items[0]["checked"]

    [item], _ = database.apply_shopping_ops(
        [
            {"op_id": "2", "type": "edit", "id": "a", "quantity": "2 pakken"},
            {"op_id": "3", "type": "check", "id": "a", "checked": True},
        ],
        "ander",
    )
    assert (item["name"], item["quantity"]) == ("Melk", "2 pakken")
    assert (item["checked"], item["checked_by"]) == (True, "ander")
    assert item["rev"] > items[0]["rev"]

    [item], _ = database.apply_shopping_ops(
        [{"op_id": "4", "type": "remove", "ids": ["a"]}], "rene"
    )
    assert item["removed"]
    assert names(database) == []

    database.apply_shopping_ops(
        [{"op_id": "5", "type": "restore", "ids": ["a"]}], "rene"
    )
    assert names(database) == ["Melk"]


def test_resent_op_is_applied_once(database: Database) -> None:
    """A phone that resends an old change does not undo a newer one."""
    check = {"op_id": "2", "type": "check", "id": "a", "checked": True}
    uncheck = {"op_id": "3", "type": "check", "id": "a", "checked": False}
    database.apply_shopping_ops([add("1", "a", "Melk"), check], "rene")
    database.apply_shopping_ops([uncheck], "ander")

    [item], rejected = database.apply_shopping_ops([check], "rene")

    assert rejected == []
    assert not item["checked"]


def test_two_phones_edit_different_fields(database: Database) -> None:
    """Both changes survive."""
    database.apply_shopping_ops([add("1", "a", "Melk", "1")], "rene")
    database.apply_shopping_ops(
        [{"op_id": "2", "type": "edit", "id": "a", "name": "Halfvolle melk"}], "rene"
    )
    [item], _ = database.apply_shopping_ops(
        [{"op_id": "3", "type": "edit", "id": "a", "quantity": "2"}], "ander"
    )
    assert (item["name"], item["quantity"]) == ("Halfvolle melk", "2")


def test_bad_op_does_not_hold_up_the_others(database: Database) -> None:
    """The good ops are applied and the bad ones reported."""
    _, rejected = database.apply_shopping_ops(
        [
            add("1", "a", "   "),
            {"op_id": "2", "type": "explode"},
            {"op_id": "3", "type": ["add"]},
            "nonsense",
            add("4", "b", "Brood"),
        ],
        "rene",
    )
    assert rejected == ["1", "2", "3", "None"]
    assert names(database) == ["Brood"]


def test_change_of_unknown_item_is_harmless(database: Database) -> None:
    """There is nothing to change, but also nothing to refuse."""
    assert database.apply_shopping_ops(
        [{"op_id": "1", "type": "check", "id": "x", "checked": True}], "rene"
    ) == ([], [])


def test_data_survives_restart(database: Database, path: Path) -> None:
    """The list is still there after closing and opening."""
    database.apply_shopping_ops([add("1", "a", "Melk")], "rene")
    database.close()
    reopened = Database(path)
    reopened.open()
    assert names(reopened) == ["Melk"]
    reopened.close()


def test_damaged_database_is_replaced_by_copy(database: Database, path: Path) -> None:
    """The copy of the last backup is used, and the damaged file is kept."""
    database.apply_shopping_ops([add("1", "a", "Melk")], "rene")
    database.make_copy()
    database.close()
    path.write_bytes(b"This is not a database" * 500)

    reopened = Database(path)
    reopened.open()
    assert names(reopened) == ["Melk"]
    reopened.close()
    assert len(list(path.parent.glob("*.damaged-*"))) == 1


def test_newer_database_is_refused(database: Database, path: Path) -> None:
    """An older version of Kookhulp must not touch a newer database."""
    database.conn.execute("PRAGMA user_version = 99")
    database.close()
    with pytest.raises(RuntimeError, match="Update Kookhulp"):
        Database(path).open()


def test_update_keeps_the_shopping_list(path: Path) -> None:
    """A database of the first version gets recipes and loses nothing."""
    path.parent.mkdir()
    conn = sqlite3.connect(path)
    conn.executescript(VERSION_1)
    conn.close()

    for _ in range(2):
        database = Database(path)
        database.open()
        assert names(database) == ["Melk"]
        assert database.cookbook.read() == {"products": [], "recipes": []}
        database.close()
