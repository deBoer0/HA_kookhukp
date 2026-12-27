"""What can be set in Home Assistant under the options of Kookhulp.

The app can change the number of servings too.
"""

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Self

from homeassistant.core import HomeAssistant, callback

CONF_PHONES = "phones"
CONF_SERVINGS = "servings"
CONF_REMIND_AT = "remind_at"
CONF_REMIND_AGAIN_AT = "remind_again_at"
DEFAULT_TIMES = {
    CONF_REMIND_AT: "20:00",
    CONF_REMIND_AGAIN_AT: "22:00",
    "dinner": "18:00",
    "lunch": "12:30",
    "breakfast": "08:00",
}


@callback
def async_available_phones(hass: HomeAssistant) -> list[str]:
    """Return the notify services of the phones with the companion app."""
    services = hass.services.async_services_for_domain("notify")
    return sorted(name for name in services if name.startswith("mobile_app_"))


@dataclass(frozen=True)
class Settings:
    """The options of the user, or the defaults."""

    chosen_phones: list[str]
    remind_at: str
    remind_again_at: str
    meal_times: dict[str, str]
    # For how many people a meal is planned, if somebody has set that.
    servings: int | None

    @classmethod
    def from_options(cls, options: Mapping[str, Any]) -> Self:
        """Read the options."""
        # A time selector adds seconds.
        times = {
            key: options.get(key, default)[:5] for key, default in DEFAULT_TIMES.items()
        }
        return cls(
            chosen_phones=options.get(CONF_PHONES, []),
            remind_at=times.pop(CONF_REMIND_AT),
            remind_again_at=times.pop(CONF_REMIND_AGAIN_AT),
            meal_times=times,
            servings=options.get(CONF_SERVINGS),
        )

    @callback
    def phones(self, hass: HomeAssistant) -> list[str]:
        """Return where to send reminders: to all phones unless some are chosen."""
        return self.chosen_phones or async_available_phones(hass)

    def as_row(self) -> dict[str, Any]:
        """Return what the app needs, in the shape of the other data."""
        return {
            "id": "settings",
            "meal_times": self.meal_times,
            "remind_at": self.remind_at,
            "servings": self.servings,
            "removed": False,
            "rev": 0,
        }
