"""Config flow for Kookhulp."""

from typing import Any

from homeassistant.config_entries import ConfigFlow, ConfigFlowResult

from .const import DOMAIN


class KookhulpConfigFlow(ConfigFlow, domain=DOMAIN):
    """Set up Kookhulp. There is nothing to configure, only to confirm."""

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Handle the confirmation."""
        if user_input is None:
            return self.async_show_form(step_id="user")
        return self.async_create_entry(title="Kookhulp", data={})
