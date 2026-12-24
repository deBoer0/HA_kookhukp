"""Websocket commands for the app."""

from typing import Any

from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect
import voluptuous as vol

from .const import DOMAIN, SIGNAL_SHOPPING_CHANGED
from .store import Store


@callback
def async_register(hass: HomeAssistant) -> None:
    """Register the commands."""
    websocket_api.async_register_command(hass, ws_shopping_subscribe)
    websocket_api.async_register_command(hass, ws_shopping_apply)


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
    """Send the whole list, followed by every change."""
    if (store := _get_store(hass, connection, msg["id"])) is None:
        return
    users = await _async_user_names(hass)

    @callback
    def send_changes(items: list[dict[str, Any]]) -> None:
        connection.send_event(msg["id"], {"type": "changes", "items": items})

    @callback
    def send_list(items: list[dict[str, Any]]) -> None:
        connection.subscriptions[msg["id"]] = async_dispatcher_connect(
            hass, SIGNAL_SHOPPING_CHANGED, send_changes
        )
        connection.send_result(msg["id"])
        connection.send_event(
            msg["id"], {"type": "list", "items": items, "users": users}
        )

    await store.async_read_shopping(send_list)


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
    def send_result(items: list[dict[str, Any]], rejected: list[str]) -> None:
        connection.send_result(msg["id"], {"items": items, "rejected": rejected})

    await store.async_apply_shopping(msg["ops"], connection.user.id, send_result)
