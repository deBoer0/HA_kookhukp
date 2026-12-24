"""Access to the database from the event loop."""

import asyncio
from collections.abc import Callable
from typing import Any

from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_send

from .const import SIGNAL_CHANGED
from .database import Database
from .validation import Changes


class Store:
    """Run database calls one by one and tell the other phones about changes."""

    def __init__(self, hass: HomeAssistant, database: Database) -> None:
        """Initialize."""
        self._hass = hass
        self._database = database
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

        def read() -> Changes:
            return {
                "items": self._database.shopping_items(),
                **self._database.cookbook.read(),
                **self._database.planning.read(),
            }

        async with self._lock:
            on_read(await self._hass.async_add_executor_job(read))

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
