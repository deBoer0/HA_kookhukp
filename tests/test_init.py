"""Tests for Kookhulp inside Home Assistant."""

import json
from pathlib import Path
from typing import Any

from homeassistant.config_entries import SOURCE_USER
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import MockConfigEntry
from pytest_homeassistant_custom_component.typing import (
    ClientSessionGenerator,
    WebSocketGenerator,
)

from custom_components.kookhulp.backup import async_pre_backup
from custom_components.kookhulp.const import DOMAIN

ADD = {"op_id": "1", "type": "add", "id": "a", "name": "Melk", "quantity": "2"}
SAVE_RECIPE = {
    "type": "kookhulp/recipe/save",
    "key": "soep",
    "base_rev": 0,
    "recipe": {
        "name": "Uiensoep",
        "servings": 4,
        "minutes": None,
        "method": "",
        "source": "",
        "ingredients": [
            {
                "product_id": "ui",
                "amount": 6,
                "unit": "stuks",
                "note": "",
                "optional": False,
            }
        ],
    },
    "new_products": [{"id": "ui", "name": "Ui", "unit": "stuks"}],
}


async def subscribe(client: Any) -> dict[str, Any]:
    """Subscribe and return the first event."""
    await client.send_json_auto_id({"type": "kookhulp/shopping/subscribe"})
    assert (await client.receive_json())["success"]
    event: dict[str, Any] = (await client.receive_json())["event"]
    return event


async def test_config_flow(hass: HomeAssistant) -> None:
    """The user only has to confirm."""
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": SOURCE_USER}
    )
    assert result["type"] is FlowResultType.FORM
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {})
    assert result["type"] is FlowResultType.CREATE_ENTRY


async def test_change_reaches_other_phone(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
) -> None:
    """A user without administrator rights can use it too."""
    phone_a = await hass_ws_client(hass)
    phone_b = await hass_ws_client(hass, hass_read_only_access_token)
    assert (await subscribe(phone_a))["items"] == []

    await phone_b.send_json_auto_id({"type": "kookhulp/shopping/apply", "ops": [ADD]})
    result = (await phone_b.receive_json())["result"]
    assert result["rejected"] == []

    event = (await phone_a.receive_json())["event"]
    assert event == {
        "type": "changes",
        "items": result["items"],
        "products": [],
        "recipes": [],
        "meals": [],
        "weekly": [],
        "stock": [],
        "shops": [],
        "barcodes": [],
        "settings": [],
    }
    assert event["items"][0]["name"] == "Melk"

    first = await subscribe(phone_b)
    assert first["items"] == result["items"]
    assert event["items"][0]["added_by"] in first["users"]


async def test_reload_keeps_subscription_and_data(
    hass: HomeAssistant, entry: MockConfigEntry, hass_ws_client: WebSocketGenerator
) -> None:
    """A phone keeps getting changes after the integration is reloaded."""
    client = await hass_ws_client(hass)
    await subscribe(client)
    assert await hass.config_entries.async_reload(entry.entry_id)
    assert (await client.receive_json())["event"]["settings"][0]["remind_at"] == "20:00"
    other = await hass_ws_client(hass)
    await other.send_json_auto_id({"type": "kookhulp/shopping/apply", "ops": [ADD]})
    assert (await other.receive_json())["success"]
    assert (await client.receive_json())["event"]["items"][0]["name"] == "Melk"


async def test_servings_of_the_household(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
) -> None:
    """Everybody can set for how many people meals are planned."""
    hass.config_entries.async_update_entry(entry, options={"remind_at": "19:00:00"})
    phone_a = await hass_ws_client(hass)
    phone_b = await hass_ws_client(hass, hass_read_only_access_token)
    assert (await subscribe(phone_a))["settings"][0]["servings"] is None
    save = {"type": "kookhulp/settings/save", "servings": 0}
    await phone_b.send_json_auto_id(save)
    assert not (await phone_b.receive_json())["success"]
    await phone_b.send_json_auto_id({**save, "servings": 3})
    result = (await phone_b.receive_json())["result"]
    assert result["settings"][0]["servings"] == 3
    assert (await phone_a.receive_json())["event"]["settings"] == result["settings"]
    assert entry.options == {"remind_at": "19:00:00", "servings": 3}
    # It is still there after a restart.
    assert await hass.config_entries.async_reload(entry.entry_id)
    assert (await subscribe(phone_b))["settings"][0]["servings"] == 3


async def test_recipe_reaches_other_phone(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
) -> None:
    """A recipe is shared, and an outdated change is refused with a clear code."""
    phone_a = await hass_ws_client(hass)
    phone_b = await hass_ws_client(hass, hass_read_only_access_token)
    await subscribe(phone_a)

    await phone_b.send_json_auto_id(SAVE_RECIPE)
    result = (await phone_b.receive_json())["result"]
    event = (await phone_a.receive_json())["event"]
    assert event == {"type": "changes", **result}
    assert event["recipes"][0]["ingredients"][0]["product_id"] == "ui"

    first = await subscribe(phone_b)
    assert (first["products"], first["recipes"]) == (
        result["products"],
        result["recipes"],
    )

    changed = {**SAVE_RECIPE["recipe"], "name": "Andere soep"}
    await phone_b.send_json_auto_id({**SAVE_RECIPE, "recipe": changed})
    assert (await phone_b.receive_json())["error"]["code"] == "conflict"


async def test_meal_reaches_other_phone(
    hass: HomeAssistant, entry: MockConfigEntry, hass_ws_client: WebSocketGenerator
) -> None:
    """A planned meal is shared, and a wrong date is refused."""
    phone_a = await hass_ws_client(hass)
    phone_b = await hass_ws_client(hass)
    await subscribe(phone_a)
    meal = {
        "date": dt_util.now().date().isoformat(),
        "slot": "dinner",
        "recipe_id": None,
        "name": "Uit eten",
        "servings": 2,
    }
    message = {"type": "kookhulp/meal/save", "key": "m", "base_rev": 0, "meal": meal}
    await phone_b.send_json_auto_id(message)
    assert (await phone_b.receive_json())["success"]
    assert (await phone_a.receive_json())["event"]["meals"][0]["name"] == "Uit eten"
    assert len((await subscribe(phone_b))["meals"]) == 1

    await phone_b.send_json_auto_id({**message, "meal": {**meal, "date": "morgen"}})
    assert (await phone_b.receive_json())["error"]["code"] == "invalid_format"


async def test_not_loaded(
    hass: HomeAssistant, entry: MockConfigEntry, hass_ws_client: WebSocketGenerator
) -> None:
    """A phone gets a clear answer while Kookhulp is off."""
    assert await hass.config_entries.async_unload(entry.entry_id)
    client = await hass_ws_client(hass)
    for message in (
        {"type": "kookhulp/shopping/subscribe"},
        {"type": "kookhulp/shopping/apply", "ops": [ADD]},
        SAVE_RECIPE,
    ):
        await client.send_json_auto_id(message)
        assert (await client.receive_json())["error"]["code"] == "not_loaded"


async def test_app_files(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    hass_client_no_auth: ClientSessionGenerator,
) -> None:
    """The app loads without a login and nothing outside of it is served."""
    client = await hass_client_no_auth()

    response = await client.get("/kookhulp-app/")
    assert response.status == 200
    assert response.content_type == "text/html"
    assert response.headers["Cache-Control"] == "no-cache"

    response = await client.get("/kookhulp-app", allow_redirects=False)
    assert response.headers["Location"] == "/kookhulp-app/"

    response = await client.get("/kookhulp-app/sw.js")
    assert response.content_type == "text/javascript"

    for path in ("missing.js", "..%2fmanifest.json"):
        assert (await client.get(f"/kookhulp-app/{path}")).status in (400, 404)


async def test_backup_writes_copy(hass: HomeAssistant, entry: MockConfigEntry) -> None:
    """A usable copy exists before the backup starts."""
    await async_pre_backup(hass)
    copy = entry.runtime_data._database.copy_path
    assert copy.read_bytes().startswith(b"SQLite format 3")


async def test_recipes_from_a_file(
    hass: HomeAssistant, entry: MockConfigEntry, hass_ws_client: WebSocketGenerator
) -> None:
    """Recipes of someone else can be added here too."""
    client = await hass_ws_client(hass)
    shared = json.loads((Path(__file__).parent / "shared_recipes.json").read_text())
    data = {key: shared[key] for key in ("recipes", "products")}
    await client.send_json_auto_id({"type": "kookhulp/recipe/import", **data})
    result = (await client.receive_json())["result"]
    assert [row["name"] for row in result["recipes"]] == [
        "Pasta bolognese",
        "Tomatensaus",
        "Pesto",
    ]
    assert len(result["products"]) == 3
