"""Tell the phones in time what has to come out of the freezer."""

from __future__ import annotations

from datetime import datetime, time, timedelta
import logging
from typing import Any

from homeassistant.core import CALLBACK_TYPE, Event, HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.event import (
    async_track_point_in_time,
    async_track_time_change,
)
from homeassistant.helpers.start import async_at_started
from homeassistant.util import dt as dt_util

from .const import PANEL_URL_PATH, SIGNAL_CHANGED
from .reminders import last_reminder, names, next_moment, texts
from .settings import Settings
from .store import Store
from .validation import Changes

_LOGGER = logging.getLogger(__name__)

EVENT_ACTION = "mobile_app_notification_action"
ACTION_PREFIX = "KOOKHULP_THAWED_"
# A last reminder that a restart got in the way of can still come this much later.
_CATCH_UP = timedelta(hours=1)


@callback
def async_available_phones(hass: HomeAssistant) -> list[str]:
    """Return the notify services of the phones with the companion app."""
    services = hass.services.async_services_for_domain("notify")
    return sorted(name for name in services if name.startswith("mobile_app_"))


class ThawReminder:
    """Send the reminders and handle the button on them."""

    def __init__(self, hass: HomeAssistant, store: Store, settings: Settings) -> None:
        """Initialize."""
        self._hass = hass
        self._store = store
        self._settings = settings
        # Meals of which the reminder can still be on a phone.
        self._shown: set[str] = set()
        self._cancel_last: CALLBACK_TYPE | None = None

    @callback
    def async_start(self) -> list[CALLBACK_TYPE]:
        """Start, and return what stops it again."""
        stops = [
            self._hass.bus.async_listen(EVENT_ACTION, self._async_on_action),
            async_dispatcher_connect(self._hass, SIGNAL_CHANGED, self._async_on_change),
            async_at_started(self._hass, self._async_on_started),
            self._async_stop_last,
        ]
        for moment in {self._settings.remind_at, self._settings.remind_again_at}:
            at = time.fromisoformat(moment)
            stops.append(
                async_track_time_change(
                    self._hass, self.async_remind, at.hour, at.minute, 0
                )
            )
        return stops

    async def async_remind(self, now: datetime) -> None:
        """Send a reminder for what cannot wait until the next first reminder."""
        now = dt_util.as_local(now)
        # The second reminder comes a little later, but is about the same meals.
        following = next_moment(now, self._settings.remind_at)
        for thaw in await self._store.async_find_thaws(self._settings, now):
            if thaw["latest"] < following:
                self._shown.add(thaw["meal"]["id"])
                await self._async_send(thaw["meal"]["id"], *texts(thaw, now), True)

    @callback
    def _async_stop_last(self) -> None:
        if self._cancel_last:
            self._cancel_last()
            self._cancel_last = None

    async def _async_on_started(self, hass: HomeAssistant) -> None:
        await self._async_remind_last(dt_util.now(), _CATCH_UP)

    async def _async_on_last(self, now: datetime) -> None:
        self._cancel_last = None
        await self._async_remind_last(dt_util.as_local(now), timedelta(minutes=1))

    async def _async_remind_last(self, now: datetime, late: timedelta) -> None:
        """Send the reminders for which this is the last moment, and plan the next."""
        thaws = await self._store.async_find_thaws(self._settings, now)
        usual = {self._settings.remind_at, self._settings.remind_again_at}
        for thaw in thaws:
            moment = last_reminder(thaw["latest"], self._settings)
            # At the usual times there is a reminder already.
            if now - late < moment <= now and f"{moment:%H:%M}" not in usual:
                self._shown.add(thaw["meal"]["id"])
                await self._async_send(thaw["meal"]["id"], *texts(thaw, now), True)
        self._async_plan_last(thaws, now)

    @callback
    def _async_plan_last(self, thaws: list[dict[str, Any]], now: datetime) -> None:
        self._async_stop_last()
        moments = [last_reminder(thaw["latest"], self._settings) for thaw in thaws]
        if ahead := [moment for moment in moments if moment > now]:
            self._cancel_last = async_track_point_in_time(
                self._hass, self._async_on_last, min(ahead)
            )

    async def _async_on_action(self, event: Event[dict[str, Any]]) -> None:
        action = str(event.data.get("action", ""))
        if not action.startswith(ACTION_PREFIX):
            return
        meal_id = action.removeprefix(ACTION_PREFIX)
        user_id = event.context.user_id
        self._shown.discard(meal_id)
        thaw = await self._store.async_thaw(
            self._settings, dt_util.now(), meal_id, user_id
        )
        user = await self._hass.auth.async_get_user(user_id) if user_id else None
        by = f" door {user.name}" if user and user.name else ""
        if thaw is None:
            title, message = "Al geregeld", "Hier hoeft niets meer voor te ontdooien."
        else:
            title = f"Geregeld{by}"
            message = f"{names(thaw)} ligt nu in de koelkast."
        await self._async_send(meal_id, title, message, False)

    async def _async_on_change(self, changes: Changes) -> None:
        """Take away a reminder when someone arranged it in the app."""
        if not any(
            changes.get(kind) for kind in ("stock", "meals", "recipes", "products")
        ):
            return
        now = dt_util.now()
        thaws = await self._store.async_find_thaws(self._settings, now)
        self._async_plan_last(thaws, now)
        for meal_id in self._shown - {thaw["meal"]["id"] for thaw in thaws}:
            self._shown.discard(meal_id)
            await self._async_send(meal_id, None, "clear_notification", False)

    @callback
    def _phones(self) -> list[str]:
        """Return where to send reminders: to all phones unless some are chosen."""
        return self._settings.chosen_phones or async_available_phones(self._hass)

    async def _async_send(
        self, meal_id: str, title: str | None, message: str, with_button: bool
    ) -> None:
        data: dict[str, Any] = {
            # A newer message about the same meal takes the place of this one.
            "tag": f"kookhulp-thaw-{meal_id}",
            "channel": "Kookhulp",
            "importance": "high",
            "priority": "high",
            "ttl": 0,
            "clickAction": f"/{PANEL_URL_PATH}",
        }
        if with_button:
            data["actions"] = [
                {"action": f"{ACTION_PREFIX}{meal_id}", "title": "Ligt eruit"}
            ]
        else:
            data["alert_once"] = True
        content = {"message": message, "data": data}
        if title is not None:
            content["title"] = title
        for service in self._phones():
            try:
                await self._hass.services.async_call(
                    "notify", service, content, blocking=True
                )
            except Exception as err:  # The other phone must still get it.
                _LOGGER.error("No reminder sent to %s: %s", service, err)
