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
from .settings import Settings
from .stock import format_size
from .store import Store
from .validation import Changes

_LOGGER = logging.getLogger(__name__)

EVENT_ACTION = "mobile_app_notification_action"
ACTION_PREFIX = "KOOKHULP_THAWED_"
# Nobody has to wake up for the last reminder.
_MORNING = time(7)
# A last reminder that a restart got in the way of can still come this much later.
_CATCH_UP = timedelta(hours=1)
_DAYS = [
    "maandag",
    "dinsdag",
    "woensdag",
    "donderdag",
    "vrijdag",
    "zaterdag",
    "zondag",
]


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
        at = time.fromisoformat(self._settings.remind_at)
        following = datetime.combine(now.date(), at, now.tzinfo)
        # The second reminder comes a little later, but is about the same meals.
        if following <= now:
            following = datetime.combine(now.date() + timedelta(days=1), at, now.tzinfo)
        for thaw in await self._store.async_find_thaws(self._settings, now):
            if thaw["latest"] < following:
                self._shown.add(thaw["meal"]["id"])
                await self._async_send(thaw["meal"]["id"], *_texts(thaw, now), True)

    def _last_reminder(self, latest: datetime) -> datetime:
        """Return when to say that this is the last moment."""
        end = time.fromisoformat(self._settings.remind_again_at)
        if latest.time() > max(end, _MORNING):
            latest += timedelta(days=1)
        elif latest.time() >= _MORNING:
            return latest
        return datetime.combine(latest.date(), _MORNING, latest.tzinfo)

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
            moment = self._last_reminder(thaw["latest"])
            # At the usual times there is a reminder already.
            if now - late < moment <= now and f"{moment:%H:%M}" not in usual:
                self._shown.add(thaw["meal"]["id"])
                await self._async_send(thaw["meal"]["id"], *_texts(thaw, now), True)
        self._async_plan_last(thaws, now)

    @callback
    def _async_plan_last(self, thaws: list[dict[str, Any]], now: datetime) -> None:
        self._async_stop_last()
        moments = [self._last_reminder(thaw["latest"]) for thaw in thaws]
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
            message = f"{_names(thaw)} ligt nu in de koelkast."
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
        for service in self._settings.phones(self._hass):
            try:
                await self._hass.services.async_call(
                    "notify", service, content, blocking=True
                )
            except Exception as err:  # The other phone must still get it.
                _LOGGER.error("No reminder sent to %s: %s", service, err)


def _names(thaw: dict[str, Any]) -> str:
    names = list(dict.fromkeys(part["product"]["name"] for part in thaw["parts"]))
    return " en ".join([", ".join(names[:-1]), names[-1]] if names[1:] else names)


def _moment(moment: datetime, now: datetime) -> str:
    days = (moment.date() - now.date()).days
    day = {0: "vandaag", 1: "morgen"}.get(days, _DAYS[moment.weekday()])
    return f"{day} om {moment:%H:%M}"


def _size(amount: float, product: dict[str, Any]) -> str:
    if product.get("leftover"):
        return "1 portie" if amount == 1 else format_size(amount, "porties")
    return format_size(amount, product["unit"])


def _texts(thaw: dict[str, Any], now: datetime) -> tuple[str, str]:
    """Return the title and the message."""
    amounts = []
    for part in thaw["parts"]:
        amount = part["amount"] or part["lot"]["amount"]
        name = part["product"]["name"]
        amounts.append(f"{name} ({_size(amount, part['product'])})" if amount else name)
    meal = thaw["meal"]
    if now - thaw["latest"] >= timedelta(minutes=1):
        until = "Het ontdooit misschien niet meer op tijd, dus haal het er meteen uit."
    elif now >= thaw["latest"]:
        until = "Dit is het laatste moment, dus haal het er nu uit."
    else:
        until = f"Uiterlijk {_moment(thaw['latest'], now)} uit de vriezer."
    return (
        f"Haal uit de vriezer: {_names(thaw)}",
        f"{', '.join(amounts)} voor {meal['name']}, "
        f"{_moment(meal['eaten_at'], now)}. {until}",
    )
