"""Access to the database from the event loop."""

import asyncio
from collections.abc import Callable
from datetime import datetime, timedelta
from typing import Any
from uuid import uuid4

from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_send

from .allocation import LEFTOVER_DAYS, find_thaws
from .const import SIGNAL_CHANGED
from .database import Database
from .settings import Settings
from .validation import Changes


class Store:
    """Run database calls one by one and tell the other phones about changes."""

    def __init__(
        self, hass: HomeAssistant, database: Database, settings: Settings
    ) -> None:
        """Initialize."""
        self._hass = hass
        self._database = database
        self._settings = settings
        self._lock = asyncio.Lock()

    async def async_open(self) -> None:
        """Open the database."""
        async with self._lock:
            await self._hass.async_add_executor_job(self._database.open)

    async def async_close(self) -> None:
        """Close the database."""
        async with self._lock:
            await self._hass.async_add_executor_job(self._database.close)

    async def async_make_copy(self) -> None:
        """Write a consistent copy of the database for a backup."""
        async with self._lock:
            await self._hass.async_add_executor_job(self._database.make_copy)

    async def async_read(self, on_read: Callable[[Changes], None]) -> None:
        """Pass everything that the app shows to on_read.

        No change can come between reading and on_read, so a phone that
        subscribes in on_read does not miss any.
        """

        async with self._lock:
            on_read(await self._hass.async_add_executor_job(self._read))

    def _read(self) -> Changes:
        return {
            "items": self._database.shopping_items(),
            **self._database.cookbook.read(),
            **self._database.planning.read(),
            "stock": self._database.stock.read(),
            **self._database.shops.read(),
            "settings": [self._settings.as_row()],
        }

    @callback
    def async_set_settings(self, settings: Settings) -> None:
        """Use other settings, and tell the phones."""
        self._settings = settings
        self.async_send_settings()

    @callback
    def async_send_settings(self) -> None:
        """Tell the phones that stayed connected about new settings."""
        self._async_notify({"settings": [self._settings.as_row()]})

    async def async_find_thaws(
        self, settings: Settings, now: datetime
    ) -> list[dict[str, Any]]:
        """Return what has to come out of the freezer."""
        async with self._lock:
            data = await self._hass.async_add_executor_job(self._read)
        return find_thaws(data, settings.meal_times, now)

    async def async_thaw(
        self, settings: Settings, now: datetime, meal_id: str, user_id: str | None
    ) -> dict[str, Any] | None:
        """Move what a meal needs from the freezer to the refrigerator.

        Returns what was moved, or None if there was nothing left to move.
        """

        def move() -> tuple[dict[str, Any] | None, Changes]:
            for thaw in find_thaws(self._read(), settings.meal_times, now):
                if thaw["meal"]["id"] == meal_id:
                    ops = [
                        {
                            "op_id": uuid4().hex,
                            "type": "stock_move",
                            "id": part["lot"]["id"],
                            "new_id": uuid4().hex,
                            "amount": part["amount"],
                            "place": "fridge",
                            "best_before": (
                                now.date() + timedelta(days=LEFTOVER_DAYS)
                            ).isoformat()
                            if part["product"].get("leftover")
                            else None,
                        }
                        for part in thaw["parts"]
                    ]
                    return thaw, self._database.apply_shopping_ops(ops, user_id)[0]
            return None, {}

        async with self._lock:
            thaw, changes = await self._hass.async_add_executor_job(move)
            self._async_notify(changes)
        return thaw

    async def async_apply_shopping(
        self,
        ops: list[Any],
        user_id: str | None,
        on_applied: Callable[[Changes, list[str]], None],
    ) -> None:
        """Apply changes, tell all phones and pass the result to on_applied."""
        async with self._lock:
            changes, rejected = await self._hass.async_add_executor_job(
                self._database.apply_shopping_ops, ops, user_id
            )
            self._async_notify(changes)
            on_applied(changes, rejected)

    async def async_change(
        self,
        change: Callable[[Database, dict[str, Any], str | None], Changes],
        data: dict[str, Any],
        user_id: str | None,
        on_changed: Callable[[Changes], None],
    ) -> None:
        """Change something other than the shopping list, and tell all phones."""
        async with self._lock:
            changes = await self._hass.async_add_executor_job(
                change, self._database, data, user_id
            )
            self._async_notify(changes)
            on_changed(changes)

    @callback
    def _async_notify(self, changes: Changes) -> None:
        if any(changes.values()):
            async_dispatcher_send(self._hass, SIGNAL_CHANGED, changes)
