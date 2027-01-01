"""Config flow for Kookhulp."""

from typing import Any

from homeassistant.config_entries import (
    ConfigEntry,
    ConfigFlow,
    ConfigFlowResult,
    OptionsFlowWithReload,
)
from homeassistant.core import callback
from homeassistant.helpers.selector import (
    NumberSelector,
    NumberSelectorConfig,
    SelectSelector,
    SelectSelectorConfig,
    TimeSelector,
)
import voluptuous as vol

from .const import DOMAIN
from .settings import (
    CONF_PHONES,
    CONF_SERVINGS,
    DEFAULT_TIMES,
)
from .thaw import async_available_phones


class KookhulpConfigFlow(ConfigFlow, domain=DOMAIN):
    """Set up Kookhulp. There is nothing to configure, only to confirm."""

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> KookhulpOptionsFlow:
        """Return the flow for the options."""
        return KookhulpOptionsFlow()

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Handle the confirmation."""
        if user_input is None:
            return self.async_show_form(step_id="user")
        return self.async_create_entry(title="Kookhulp", data={})


class KookhulpOptionsFlow(OptionsFlowWithReload):
    """Set when and where reminders come, and when dinner is, and for how many."""

    async def async_step_init(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Show and save the options."""
        if user_input is not None:
            if CONF_SERVINGS in user_input:
                # The selector gives a float.
                servings = int(user_input[CONF_SERVINGS])
                user_input = {**user_input, CONF_SERVINGS: servings}
            return self.async_create_entry(data=user_input)
        options = self.config_entry.options
        chosen = options.get(CONF_PHONES, [])
        # A phone that is gone for now must not disappear from the choice.
        phones = sorted({*async_available_phones(self.hass), *chosen})
        schema: dict[Any, Any] = {
            vol.Optional(CONF_PHONES, default=chosen): SelectSelector(
                SelectSelectorConfig(options=phones, multiple=True)
            ),
            # Not a default, so that it can be made empty again.
            vol.Optional(
                CONF_SERVINGS,
                description={"suggested_value": options.get(CONF_SERVINGS)},
            ): NumberSelector(NumberSelectorConfig(min=1, max=100, step=1, mode="box")),
        }
        for key, default in DEFAULT_TIMES.items():
            schema[vol.Required(key, default=options.get(key, default))] = (
                TimeSelector()
            )
        return self.async_show_form(step_id="init", data_schema=vol.Schema(schema))
