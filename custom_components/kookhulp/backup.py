"""Make sure that a backup contains a usable database."""

from homeassistant.core import HomeAssistant

from .const import DOMAIN


async def async_pre_backup(hass: HomeAssistant) -> None:
    """Write a consistent copy, in case the database changes during the backup."""
    for entry in hass.config_entries.async_loaded_entries(DOMAIN):
        await entry.runtime_data.async_make_copy()


async def async_post_backup(hass: HomeAssistant) -> None:
    """Do nothing. The copy stays, as a safety net for a damaged database."""
