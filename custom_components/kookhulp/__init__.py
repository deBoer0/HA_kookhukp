"""Kookhulp: a shared shopping list and recipes, also without a connection."""

from pathlib import Path

from homeassistant.components import frontend, panel_custom
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import ConfigType

from . import websocket_api
from .const import DOMAIN, PANEL_URL_PATH
from .database import Database
from .http import AppView, load_app_files
from .settings import Settings
from .store import Store
from .thaw import ThawReminder

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

type KookhulpConfigEntry = ConfigEntry[Store]


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Register what stays for as long as Home Assistant runs."""
    view = AppView(await hass.async_add_executor_job(load_app_files))
    hass.http.register_view(view)
    hass.data[DOMAIN] = view
    websocket_api.async_register(hass)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: KookhulpConfigEntry) -> bool:
    """Open the database and show the app in the sidebar."""
    settings = Settings.from_options(entry.options)
    database = Database(Path(hass.config.path(DOMAIN, f"{DOMAIN}.db")))
    store = Store(hass, database, settings)
    await store.async_open()
    entry.runtime_data = store

    view: AppView = hass.data[DOMAIN]
    await panel_custom.async_register_panel(
        hass,
        frontend_url_path=PANEL_URL_PATH,
        webcomponent_name="kookhulp-panel",
        sidebar_title="Kookhulp",
        sidebar_icon="mdi:chef-hat",
        module_url=view.panel_url,
    )
    for stop in ThawReminder(hass, store, settings).async_start():
        entry.async_on_unload(stop)
    store.async_send_settings()
    return True


async def async_unload_entry(hass: HomeAssistant, entry: KookhulpConfigEntry) -> bool:
    """Close the database. The data stays, also if the entry is removed."""
    frontend.async_remove_panel(hass, PANEL_URL_PATH)
    await entry.runtime_data.async_close()
    return True
