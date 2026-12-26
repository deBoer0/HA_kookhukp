"""Checks that apply to all kinds of data."""

from datetime import date
from typing import Any

import voluptuous as vol

ID = vol.All(str, vol.Match(r"^[A-Za-z0-9-]{1,64}$"))
NAME = vol.All(str, vol.Strip, vol.Length(min=1, max=200))
QUANTITY = vol.All(str, vol.Strip, vol.Length(max=100))
AMOUNT = vol.All(vol.Any(int, float), vol.Range(min=0, min_included=False, max=1e6))
REV = vol.All(int, vol.Range(min=0))

# When something is eaten, in the order of the day.
SLOTS = ["breakfast", "lunch", "dinner", "dessert"]

IDS = vol.All([ID], vol.Length(min=1, max=1000))


def DAY(value: Any) -> str:  # noqa: N802
    """Check a date and return it as it is stored, such as 2026-12-24."""
    try:
        return date.fromisoformat(value).isoformat()
    except (TypeError, ValueError) as err:
        raise vol.Invalid("expected a date") from err


SET_REMOVED = {vol.Required("key"): ID, vol.Required("removed"): bool}

# How much to buy: a number of a certain size, in the unit of the product. The
# quantity is the same as text, or the only thing we know.
PURCHASE = {
    vol.Optional("product_id", default=None): vol.Any(None, ID),
    vol.Optional("count", default=None): vol.Any(
        None, vol.All(int, vol.Range(min=1, max=10000))
    ),
    vol.Optional("size", default=None): vol.Any(None, AMOUNT),
}

type Changes = dict[str, list[dict[str, Any]]]


class RefusedError(Exception):
    """A change that cannot be made. The app explains the code to the user."""

    def __init__(self, code: str, message: str) -> None:
        """Initialize."""
        super().__init__(message)
        self.code = code


def must_write(
    current: dict[str, Any] | None, wanted: dict[str, Any], base_rev: int
) -> bool:
    """Return False if a phone resends what was saved before."""
    if current is None:
        if base_rev:
            raise RefusedError("not_found", "This does not exist")
        return True
    if not current["removed"] and all(
        current[key] == value for key, value in wanted.items()
    ):
        return False
    if current["rev"] != base_rev:
        raise RefusedError("conflict", "Someone else changed this")
    return True


def existing(row: dict[str, Any] | None) -> dict[str, Any]:
    """Return the row, or refuse the change if there is none."""
    if row is None:
        raise RefusedError("not_found", "This does not exist")
    return row
