"""Tests for the reminders about the freezer."""

from collections.abc import Callable
from datetime import datetime, timedelta
from typing import Any

from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import Context, HomeAssistant, ServiceCall
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.util import dt as dt_util
import pytest
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    MockUser,
    async_fire_time_changed,
    async_mock_service,
)

from custom_components.kookhulp.database import Database

LINE = {
    "product_id": "kip",
    "part_id": None,
    "amount": 500,
    "unit": "g",
    "note": "",
    "optional": False,
}


async def use[T](
    hass: HomeAssistant, entry: MockConfigEntry, call: Callable[[Database], T]
) -> T:
    """Use the database, but not at the same time as a reminder does.

    Moving the clock can start a reminder, which reads the database as well.
    """
    store = entry.runtime_data
    async with store._lock:
        return await hass.async_add_executor_job(call, store._database)


@pytest.fixture
def phones(hass: HomeAssistant) -> list[list[ServiceCall]]:
    """Return the messages that both phones get."""
    return [
        async_mock_service(hass, "notify", f"mobile_app_{name}") for name in ("a", "b")
    ]


@pytest.fixture
async def meal_day(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    phones: Any,
    freezer: FrozenDateTimeFactory,
) -> datetime:
    """Plan chicken from the freezer for tomorrow at 18:00."""
    # Not today: the clock must not go back to before the reminders were set.
    now = (dt_util.now() + timedelta(days=1)).replace(
        hour=12, minute=0, second=0, microsecond=0
    )
    freezer.move_to(now)
    tomorrow = now + timedelta(days=1)
    product = {"name": "Kip", "unit": "g", "units": [], "thaw_hours": 20}
    recipe = {
        "name": "Kip tandoori",
        "servings": 2,
        "minutes": None,
        "method": "",
        "source": "",
        "ingredients": [LINE],
    }
    meal = {
        "date": tomorrow.date().isoformat(),
        "slot": "dinner",
        "recipe_id": "r",
        "name": "Kip tandoori",
        "servings": 2,
    }

    def fill(database: Database) -> None:
        names: dict[str, Any] = {"aliases": [], "substitutes": []}
        base: dict[str, Any] = {"base_rev": 0, "new_products": []}
        database.cookbook.save_product(
            {**base, "key": "kip", "product": {**product, **names}}, None
        )
        database.cookbook.save_recipe({**base, "key": "r", "recipe": recipe}, None)
        database.planning.save_meal({"key": "m", "base_rev": 0, "meal": meal}, None)
        lot = {"product_id": "kip", "size": 500, "amount": 1000, "place": "freezer"}
        database.apply_shopping_ops(
            [{"op_id": "1", "type": "stock_add", "id": "k", **lot}], None
        )

    await use(hass, entry, fill)
    return now


async def at(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, moment: datetime
) -> None:
    """Let the time pass."""
    freezer.move_to(moment)
    async_fire_time_changed(hass, moment)
    await hass.async_block_till_done(wait_background_tasks=True)


async def test_reminder_and_button(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    phones: list[list[ServiceCall]],
    meal_day: datetime,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Both phones get it twice, until someone presses the button."""
    await at(hass, freezer, meal_day.replace(hour=20))
    for phone in phones:
        [call] = phone
        assert call.data["title"] == "Haal uit de vriezer: Kip"
        assert call.data["message"] == (
            "Kip (500 g) voor Kip tandoori, morgen om 18:00. "
            "Uiterlijk vandaag om 22:00 uit de vriezer."
        )
    [action] = call.data["data"]["actions"]
    assert action["title"] == "Ligt eruit"

    await at(hass, freezer, meal_day.replace(hour=22))
    assert [len(phone) for phone in phones] == [2, 2]

    user = MockUser(name="Rene").add_to_hass(hass)
    for title in ("Geregeld door Rene", "Al geregeld"):
        hass.bus.async_fire(
            "mobile_app_notification_action",
            {"action": action["action"]},
            context=Context(user_id=user.id),
        )
        await hass.async_block_till_done()
        assert phones[1][-1].data["title"] == title
        assert "actions" not in phones[1][-1].data["data"]
    assert [
        (lot["place"], lot["amount"])
        for lot in await use(hass, entry, lambda database: database.stock.read())
    ] == [("freezer", 500), ("fridge", 500)]

    await at(hass, freezer, meal_day.replace(hour=20) + timedelta(days=1))
    assert [len(phone) for phone in phones] == [4, 4]


async def test_too_early(
    hass: HomeAssistant,
    phones: list[list[ServiceCall]],
    meal_day: datetime,
    entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
) -> None:
    """The reminder comes the evening before, not two evenings before."""
    await hass.async_add_executor_job(
        entry.runtime_data._database.conn.execute,
        "UPDATE meal SET date = date(date, '+1 day')",
    )
    await at(hass, freezer, meal_day.replace(hour=20))
    assert phones == [[], []]


async def test_arranged_in_the_app(
    hass: HomeAssistant,
    phones: list[list[ServiceCall]],
    meal_day: datetime,
    entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
) -> None:
    """The reminder disappears from the phones."""
    await at(hass, freezer, meal_day.replace(hour=20))
    op = {"op_id": "2", "type": "stock_edit", "id": "k", "place": "fridge"}
    await entry.runtime_data.async_apply_shopping([op], None, lambda *_: None)
    await hass.async_block_till_done()
    for phone in phones:
        assert phone[-1].data["message"] == "clear_notification"
        assert phone[-1].data["data"]["tag"] == phone[0].data["data"]["tag"]


async def test_options(
    hass: HomeAssistant,
    phones: list[list[ServiceCall]],
    meal_day: datetime,
    entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
) -> None:
    """The user can choose one phone and another time."""
    flow = await hass.config_entries.options.async_init(entry.entry_id)
    assert flow["type"] is FlowResultType.FORM
    options = {
        "phones": ["mobile_app_b"],
        "remind_at": "19:30:00",
        "remind_again_at": "21:00:00",
        "dinner": "18:30:00",
        "lunch": "12:30:00",
        "breakfast": "08:00:00",
        "servings": 4.0,
    }
    await hass.config_entries.options.async_configure(flow["flow_id"], options)
    await hass.async_block_till_done()
    assert repr(entry.options["servings"]) == "4"
    await at(hass, freezer, meal_day.replace(hour=19, minute=29))
    assert phones == [[], []]
    await at(hass, freezer, meal_day.replace(hour=19, minute=30))
    assert [len(phone) for phone in phones] == [0, 1]
    assert "morgen om 18:30" in phones[1][0].data["message"]


async def test_a_phone_that_fails(
    hass: HomeAssistant,
    phones: list[list[ServiceCall]],
    meal_day: datetime,
    freezer: FrozenDateTimeFactory,
) -> None:
    """The other phone still gets the reminder."""
    hass.services.async_remove("notify", "mobile_app_a")
    hass.services.async_register(
        "notify", "mobile_app_a", lambda call: 1 / 0
    )  # Anything can go wrong there.
    await at(hass, freezer, meal_day.replace(hour=20))
    assert len(phones[1]) == 1


async def test_leftovers(
    hass: HomeAssistant,
    phones: list[list[ServiceCall]],
    meal_day: datetime,
    entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Soup from the freezer comes out by the serving, and gets a new date."""
    lot = {"product_id": None, "name": "Soep", "size": None, "amount": 3}
    op = {"op_id": "9", "type": "stock_add", "id": "s", **lot, "place": "freezer"}
    meal = {
        "date": (meal_day + timedelta(days=1)).date().isoformat(),
        "slot": "dinner",
        "recipe_id": None,
        "name": "Soep",
        "servings": 2,
        "leftover": True,
    }

    def fill(database: Database) -> None:
        database.apply_shopping_ops([op], None)
        database.planning.save_meal(
            {"key": "m", "base_rev": rev, "meal": meal, "new_products": []}, None
        )

    [row] = (await use(hass, entry, lambda database: database.planning.read()))["meals"]
    rev = row["rev"]
    await use(hass, entry, fill)
    await at(hass, freezer, meal_day.replace(hour=17))
    await at(hass, freezer, meal_day.replace(hour=20))
    call = phones[0][-1]
    assert call.data["message"].startswith("Soep (2 porties) voor Soep, morgen")
    hass.bus.async_fire(
        "mobile_app_notification_action",
        {"action": call.data["data"]["actions"][0]["action"]},
    )
    await hass.async_block_till_done()
    until = (meal_day + timedelta(days=2)).date().isoformat()
    assert [
        (lot["place"], lot["amount"], lot["best_before"])
        for lot in await use(hass, entry, lambda database: database.stock.read())
        if lot["name"]
    ] == [("freezer", 1, None), ("fridge", 2, until)]


async def set_hours(hass: HomeAssistant, entry: MockConfigEntry, hours: float) -> None:
    """Change how long the chicken takes, as someone does in the app."""
    cookbook = await use(hass, entry, lambda database: database.cookbook.read())
    [row] = [p for p in cookbook["products"] if p["id"] == "kip"]
    product = {"name": "Kip", "unit": "g", "units": [], "thaw_hours": hours}
    await entry.runtime_data.async_change(
        lambda db, data, user: db.cookbook.save_product(data, user),
        {
            "key": "kip",
            "base_rev": row["rev"],
            "new_products": [],
            "product": {**product, "aliases": [], "substitutes": []},
        },
        None,
        lambda _: None,
    )


async def test_last_moment(
    hass: HomeAssistant,
    phones: list[list[ServiceCall]],
    meal_day: datetime,
    entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
) -> None:
    """It also comes at the last moment, for what was planned after the evening."""
    # As long as it needs no time, there is nothing to say in the evening.
    await set_hours(hass, entry, 0)
    tomorrow = meal_day + timedelta(days=1)
    await at(hass, freezer, tomorrow.replace(hour=8))
    assert phones == [[], []]
    await set_hours(hass, entry, 8)
    await hass.async_block_till_done()
    await at(hass, freezer, tomorrow.replace(hour=9, minute=59))
    assert phones == [[], []]
    await at(hass, freezer, tomorrow.replace(hour=10))
    for phone in phones:
        [call] = phone
        assert call.data["message"].endswith(
            "vandaag om 18:00. Dit is het laatste moment, dus haal het er nu uit."
        )
        assert call.data["data"]["actions"]
    await at(hass, freezer, tomorrow.replace(hour=11))
    assert len(phones[0]) == 1


async def test_last_moment_at_night(
    hass: HomeAssistant,
    phones: list[list[ServiceCall]],
    meal_day: datetime,
    entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Nobody has to wake up for it."""
    await set_hours(hass, entry, 16)
    await hass.async_block_till_done()
    for hour in (20, 22):
        await at(hass, freezer, meal_day.replace(hour=hour))
    assert len(phones[0]) == 2
    tomorrow = meal_day + timedelta(days=1)
    await at(hass, freezer, tomorrow.replace(hour=2))
    assert len(phones[0]) == 2
    await at(hass, freezer, tomorrow.replace(hour=7))
    assert len(phones[0]) == 3
    assert "misschien niet meer op tijd" in phones[0][-1].data["message"]


async def test_restart_at_the_last_moment(
    hass: HomeAssistant,
    phones: list[list[ServiceCall]],
    meal_day: datetime,
    entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
) -> None:
    """The reminder comes after the restart."""
    await set_hours(hass, entry, 8)
    await hass.async_block_till_done()
    await hass.config_entries.async_unload(entry.entry_id)
    await at(hass, freezer, (meal_day + timedelta(days=1)).replace(hour=10, minute=5))
    assert phones == [[], []]
    await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    assert [len(phone) for phone in phones] == [1, 1]
