"""Websocket commands for the app."""

from collections.abc import Callable
from typing import Any

from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect
import voluptuous as vol

from .const import DOMAIN, SIGNAL_CHANGED
from .cookbook import SAVE_PRODUCT, SAVE_RECIPE
from .database import Database
from .planning import SAVE_MEAL, SAVE_WEEKLY, SET_LISTED
from .settings import CONF_SERVINGS, Settings
from .shops import SAVE_SHOP
from .store import Store
from .validation import SET_REMOVED, Changes, RefusedError

type Change = Callable[[Database, dict[str, Any], str | None], Changes]

# These need a connection, unlike changes of the shopping list.
_CHANGES: list[tuple[str, dict[Any, Any], Change]] = [
    ("product/save", SAVE_PRODUCT, lambda db, *args: db.cookbook.save_product(*args)),
    (
        "product/set_removed",
        SET_REMOVED,
        lambda db, *args: db.cookbook.set_product_removed(*args),
    ),
    ("recipe/save", SAVE_RECIPE, lambda db, *args: db.cookbook.save_recipe(*args)),
    (
        "recipe/set_removed",
        SET_REMOVED,
        lambda db, *args: db.cookbook.set_recipe_removed(*args),
    ),
    ("meal/save", SAVE_MEAL, lambda db, *args: db.planning.save_meal(*args)),
    (
        "meal/set_removed",
        SET_REMOVED,
        lambda db, *args: db.planning.set_meal_removed(*args),
    ),
    ("weekly/save", SAVE_WEEKLY, lambda db, *args: db.planning.save_weekly(*args)),
    (
        "weekly/set_removed",
        SET_REMOVED,
        lambda db, *args: db.planning.set_weekly_removed(*args),
    ),
    (
        "planning/set_listed",
        SET_LISTED,
        lambda db, *args: db.planning.set_listed(*args),
    ),
    ("shop/save", SAVE_SHOP, lambda db, *args: db.shops.save(*args)),
    ("shop/set_removed", SET_REMOVED, lambda db, *args: db.shops.set_removed(*args)),
]


@callback
def async_register(hass: HomeAssistant) -> None:
    """Register the commands."""
    websocket_api.async_register_command(hass, ws_shopping_subscribe)
    websocket_api.async_register_command(hass, ws_shopping_apply)
    websocket_api.async_register_command(hass, ws_settings_save)
    for command, schema, change in _CHANGES:
        _register_change(hass, command, schema, change)


def _get_store(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg_id: int
) -> Store | None:
    """Return the store, or answer that Kookhulp is not running."""
    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    if not entries:
        connection.send_error(msg_id, "not_loaded", "Kookhulp is not loaded")
        return None
    store: Store = entries[0].runtime_data
    return store


def _all_kinds(changes: Changes) -> Changes:
    """Fill in the kinds without a change, so the app does not have to check."""
    kinds = ["items", "products", "recipes", "meals", "weekly", "stock", "shops"]
    return {kind: changes.get(kind, []) for kind in [*kinds, "settings"]}


async def _async_user_names(hass: HomeAssistant) -> dict[str, str]:
    """Return the names of the people in this house by user id."""
    return {
        user.id: user.name
        for user in await hass.auth.async_get_users()
        if user.name and not user.system_generated
    }


@websocket_api.websocket_command({vol.Required("type"): "kookhulp/shopping/subscribe"})
@websocket_api.async_response
async def ws_shopping_subscribe(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send everything that the app shows, followed by every change.

    The name dates from when there was only a shopping list. It stays, because a
    phone can still have an older version of the app.
    """
    if (store := _get_store(hass, connection, msg["id"])) is None:
        return
    users = await _async_user_names(hass)

    @callback
    def send_changes(changes: Changes) -> None:
        connection.send_event(
            msg["id"],
            {"type": "changes", **_all_kinds(changes)},
        )

    @callback
    def send_all(data: Changes) -> None:
        connection.subscriptions[msg["id"]] = async_dispatcher_connect(
            hass, SIGNAL_CHANGED, send_changes
        )
        connection.send_result(msg["id"])
        connection.send_event(msg["id"], {"type": "list", "users": users, **data})

    await store.async_read(send_all)


@websocket_api.websocket_command(
    {
        vol.Required("type"): "kookhulp/shopping/apply",
        # The ops are checked one by one later on. One bad op must not hold up
        # the others that a phone saved while it was offline.
        vol.Required("ops"): vol.All(list, vol.Length(max=200)),
    }
)
@websocket_api.async_response
async def ws_shopping_apply(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Apply the changes of a phone."""
    if (store := _get_store(hass, connection, msg["id"])) is None:
        return

    @callback
    def send_result(changes: Changes, rejected: list[str]) -> None:
        connection.send_result(msg["id"], {**changes, "rejected": rejected})

    await store.async_apply_shopping(msg["ops"], connection.user.id, send_result)


@websocket_api.websocket_command(
    {
        vol.Required("type"): "kookhulp/settings/save",
        vol.Required("servings"): vol.All(int, vol.Range(min=1, max=100)),
    }
)
@callback
def ws_settings_save(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Change what the people in this house can set in the app itself."""
    if (store := _get_store(hass, connection, msg["id"])) is None:
        return
    entry = hass.config_entries.async_loaded_entries(DOMAIN)[0]
    options = {**entry.options, CONF_SERVINGS: msg["servings"]}
    hass.config_entries.async_update_entry(entry, options=options)
    settings = Settings.from_options(options)
    store.async_set_settings(settings)
    connection.send_result(msg["id"], _all_kinds({"settings": [settings.as_row()]}))


def _register_change(
    hass: HomeAssistant,
    command: str,
    schema: dict[Any, Any],
    change: Change,
) -> None:
    """Register a command for a change."""

    @websocket_api.websocket_command(
        {vol.Required("type"): f"{DOMAIN}/{command}", **schema}
    )
    @websocket_api.async_response
    async def ws_change(
        hass: HomeAssistant,
        connection: websocket_api.ActiveConnection,
        msg: dict[str, Any],
    ) -> None:
        if (store := _get_store(hass, connection, msg["id"])) is None:
            return

        @callback
        def send_result(changes: Changes) -> None:
            connection.send_result(msg["id"], _all_kinds(changes))

        try:
            await store.async_change(change, msg, connection.user.id, send_result)
        except RefusedError as err:
            connection.send_error(msg["id"], err.code, str(err))

    websocket_api.async_register_command(hass, ws_change)
