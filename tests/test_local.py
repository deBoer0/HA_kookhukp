"""Tests for the app on one phone, without Home Assistant."""

from collections.abc import Iterator
from datetime import datetime, timedelta
import json
from pathlib import Path
import sqlite3
from typing import Any
from zoneinfo import ZoneInfo

from freezegun.api import FrozenDateTimeFactory
from kookhulp_local import Local
import pytest

ZONE = "Europe/Amsterdam"
NOON = datetime(2027, 1, 12, 12, tzinfo=ZoneInfo(ZONE))
TOMORROW = NOON + timedelta(days=1)


@pytest.fixture
def local(tmp_path: Path, freezer: FrozenDateTimeFactory) -> Iterator[Local]:
    """Return an empty app, on a day at noon."""
    freezer.move_to(NOON)
    local = Local(str(tmp_path / "kookhulp" / "kookhulp.db"))
    yield local
    local.close()


def ask(local: Local, kind: str, **data: Any) -> dict[str, Any]:
    """Ask something the way the app does."""
    message = json.dumps({"type": f"kookhulp/{kind}", **data})
    answer: dict[str, Any] = json.loads(local.handle(message, ZONE))
    return answer


def read(local: Local) -> dict[str, Any]:
    """Return everything that the app shows."""
    result: dict[str, Any] = ask(local, "shopping/subscribe")["result"]
    return result


def at(local: Local, freezer: FrozenDateTimeFactory, when: datetime) -> dict[str, Any]:
    """Let an alarm go off."""
    freezer.move_to(when)
    answer: dict[str, Any] = json.loads(local.check(ZONE))
    return answer


def when(answer: dict[str, Any]) -> datetime | None:
    """Return when the phone has to check again."""
    moment = answer["next_check"]
    return moment and datetime.fromtimestamp(moment / 1000, NOON.tzinfo)


def plan_chicken(local: Local, hours: float = 20) -> dict[str, Any]:
    """Plan chicken from the freezer for tomorrow at 18:00."""
    line = {"product_id": "kip", "amount": 500, "unit": "g", "note": ""}
    recipe = {
        "name": "Kip tandoori",
        "servings": 2,
        "minutes": None,
        "method": "",
        "source": "",
        "ingredients": [{**line, "optional": False}],
    }
    chicken = {"id": "kip", "name": "Kip", "unit": "g", "thaw_hours": hours}
    saved = ask(
        local,
        "recipe/save",
        key="r",
        base_rev=0,
        recipe=recipe,
        new_products=[chicken],
    )
    assert saved["result"]["recipes"][0]["name"] == "Kip tandoori"
    lot = {"product_id": "kip", "size": 500, "amount": 1000, "place": "freezer"}
    op = {"op_id": "1", "type": "stock_add", "id": "k", **lot}
    assert ask(local, "shopping/apply", ops=[op])["result"]["rejected"] == []
    meal = {
        "date": TOMORROW.date().isoformat(),
        "slot": "dinner",
        "recipe_id": "r",
        "name": "Kip tandoori",
        "servings": 2,
    }
    return ask(local, "meal/save", key="m", base_rev=0, meal=meal)


def test_reminder_and_button(local: Local, freezer: FrozenDateTimeFactory) -> None:
    """It comes twice, until someone presses the button."""
    assert when(plan_chicken(local)) == NOON.replace(hour=20)
    first = at(local, freezer, NOON.replace(hour=20))
    assert first["show"] == [
        {
            "meal_id": "m",
            "title": "Haal uit de vriezer: Kip",
            "text": "Kip (500 g) voor Kip tandoori, morgen om 18:00. "
            "Uiterlijk vandaag om 22:00 uit de vriezer.",
            "button": True,
        }
    ]
    assert when(first) == NOON.replace(hour=22)
    assert len(at(local, freezer, NOON.replace(hour=22))["show"]) == 1

    for title in ("Geregeld", "Al geregeld"):
        answer = json.loads(local.thawed("m", ZONE))
        [row] = answer["show"]
        assert (row["title"], row["button"]) == (title, False)
        assert answer["clear"] == []
        assert answer["next_check"] is None
        assert len(answer["changes"]["stock"]) == (2 if title == "Geregeld" else 0)
    assert [(lot["place"], lot["amount"]) for lot in read(local)["stock"]] == [
        ("freezer", 500),
        ("fridge", 500),
    ]


def test_phone_was_off(local: Local, freezer: FrozenDateTimeFactory) -> None:
    """What was missed comes once, as soon as the phone is on again."""
    plan_chicken(local)
    late = at(local, freezer, TOMORROW.replace(hour=9))
    [row] = late["show"]
    assert "misschien niet meer op tijd" in row["text"]
    assert at(local, freezer, TOMORROW.replace(hour=9, minute=1))["show"] == []


def test_phone_was_off_until_after_the_meal(
    local: Local, freezer: FrozenDateTimeFactory
) -> None:
    """There is nothing left to say then."""
    plan_chicken(local)
    late = at(local, freezer, TOMORROW.replace(hour=19))
    assert (late["show"], late["next_check"]) == ([], None)


def test_arranged_in_the_app(local: Local, freezer: FrozenDateTimeFactory) -> None:
    """The reminder goes away."""
    plan_chicken(local)
    at(local, freezer, NOON.replace(hour=20))
    op = {"op_id": "2", "type": "stock_edit", "id": "k", "place": "fridge"}
    answer = ask(local, "shopping/apply", ops=[op])
    assert (answer["show"], answer["clear"]) == ([], ["m"])
    assert answer["next_check"] is None
    assert ask(local, "shopping/apply", ops=[])["clear"] == []


def test_last_moment(local: Local, freezer: FrozenDateTimeFactory) -> None:
    """It also comes at the last moment."""
    plan_chicken(local, hours=8)
    for hour in (20, 22):
        at(local, freezer, NOON.replace(hour=hour))
    answer = at(local, freezer, TOMORROW.replace(hour=8))
    assert (answer["show"], when(answer)) == ([], TOMORROW.replace(hour=10))
    [row] = at(local, freezer, TOMORROW.replace(hour=10))["show"]
    assert "Dit is het laatste moment" in row["text"]


def test_planned_too_late(local: Local) -> None:
    """Whoever plans it now sees that in the app, and gets no notification for it."""
    answer = plan_chicken(local, hours=48)
    assert answer["show"] == []
    assert when(answer) == NOON.replace(hour=20)


def test_change_while_an_alarm_is_late(
    local: Local, freezer: FrozenDateTimeFactory
) -> None:
    """The reminder comes with the change then, and not twice."""
    plan_chicken(local)
    freezer.move_to(NOON.replace(hour=20, minute=1))
    add = {"op_id": "3", "type": "add", "id": "a", "name": "Melk"}
    assert len(ask(local, "shopping/apply", ops=[add])["show"]) == 1
    assert at(local, freezer, NOON.replace(hour=20, minute=2))["show"] == []


def test_settings(local: Local, freezer: FrozenDateTimeFactory, tmp_path: Path) -> None:
    """The times can be changed, and stay after a restart."""
    plan_chicken(local)
    answer = ask(
        local, "settings/save", dinner="19:30", remind_at="19:00", servings=None
    )
    assert when(answer) == NOON.replace(hour=19)
    [row] = answer["result"]["settings"]
    assert row["meal_times"]["dinner"] == "19:30"
    assert "result" in ask(local, "settings/save", servings=3)
    assert ask(local, "settings/save", remind_at="25:00")["error"] == "invalid_format"
    local.close()
    local.__init__(str(tmp_path / "kookhulp" / "kookhulp.db"))  # type: ignore[misc]
    [row] = read(local)["settings"]
    assert (row["servings"], row["remind_at"], row["remind_again_at"]) == (
        3,
        "19:00",
        "22:00",
    )
    [row] = at(local, freezer, NOON.replace(hour=19))["show"]
    assert "morgen om 19:30" in row["text"]


def test_refused(local: Local) -> None:
    """The app gets the same codes as from Home Assistant."""
    shop = {"base_rev": 0, "shop": {"name": "Slager"}}
    assert ask(local, "shop/save", key="x", **shop)["error"] == "name_taken"
    assert ask(local, "shop/save", key="x")["error"] == "invalid_format"
    assert ask(local, "something/else")["error"] == "invalid_format"


def test_backup_and_restore(
    local: Local, freezer: FrozenDateTimeFactory, tmp_path: Path
) -> None:
    """Everything is back as it was, also on another phone."""
    plan_chicken(local)
    ask(local, "settings/save", remind_at="19:00")
    at(local, freezer, NOON.replace(hour=19))
    before = read(local)
    copy = tmp_path / "copy.db"
    assert json.loads(local.backup(str(copy), ZONE))["result"] is True

    freezer.move_to(NOON.replace(hour=21))
    other = Local(str(tmp_path / "other" / "kookhulp.db"))
    add = {"op_id": "3", "type": "add", "id": "a", "name": "Melk"}
    for app in (local, other):
        ask(app, "shopping/apply", ops=[add])
        answer = json.loads(app.restore(str(copy), ZONE))
        assert answer["result"] is True
        assert answer["clear"] == (["m"] if app is local else [])
        # What is still to come is announced, but not what was due before.
        assert answer["show"] == []
        assert when(answer) == NOON.replace(hour=22)
        assert read(app) == before
    other.close()
    files = sorted(path.name for path in (tmp_path / "other").iterdir())
    assert files == ["kookhulp.db"]


def test_restore_of_something_else(local: Local, tmp_path: Path) -> None:
    """Nothing changes."""
    plan_chicken(local)
    before = read(local)
    text = tmp_path / "text.db"
    text.write_text("Dit is geen database, maar wel een bestand." * 50)
    cut = tmp_path / "cut.db"
    local.backup(str(cut), ZONE)
    cut.write_bytes(cut.read_bytes()[:-8192])
    empty = tmp_path / "empty.db"
    empty.touch()
    for path in (text, cut, empty, tmp_path / "missing.db"):
        answer = json.loads(local.restore(str(path), ZONE))
        assert answer["error"] == "invalid_backup"
    newer = tmp_path / "newer.db"
    local.backup(str(newer), ZONE)
    with sqlite3.connect(newer) as conn:
        conn.execute("PRAGMA user_version = 999")
    assert json.loads(local.restore(str(newer), ZONE))["error"] == "newer_backup"
    assert read(local) == before
