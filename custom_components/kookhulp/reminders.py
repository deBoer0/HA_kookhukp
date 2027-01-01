"""What to say about the freezer, and when.

This does not need Home Assistant: the Android app uses it too.
"""

from __future__ import annotations

from datetime import datetime, time, timedelta
from typing import Any
from uuid import uuid4

from .allocation import LEFTOVER_DAYS
from .settings import Settings
from .stock import format_size

# Nobody has to wake up for the last reminder.
_MORNING = time(7)
_DAYS = [
    "maandag",
    "dinsdag",
    "woensdag",
    "donderdag",
    "vrijdag",
    "zaterdag",
    "zondag",
]


def next_moment(now: datetime, clock: str) -> datetime:
    """Return when it is this late for the first time after now."""
    at = time.fromisoformat(clock)
    following = datetime.combine(now.date(), at, now.tzinfo)
    if following <= now:
        following = datetime.combine(now.date() + timedelta(days=1), at, now.tzinfo)
    return following


def last_reminder(latest: datetime, settings: Settings) -> datetime:
    """Return when to say that this is the last moment."""
    end = time.fromisoformat(settings.remind_again_at)
    if latest.time() > max(end, _MORNING):
        latest += timedelta(days=1)
    elif latest.time() >= _MORNING:
        return latest
    return datetime.combine(latest.date(), _MORNING, latest.tzinfo)


def thaw_ops(thaw: dict[str, Any], now: datetime) -> list[dict[str, Any]]:
    """Return the changes that move what a meal needs to the refrigerator."""
    return [
        {
            "op_id": uuid4().hex,
            "type": "stock_move",
            "id": part["lot"]["id"],
            "new_id": uuid4().hex,
            "amount": part["amount"],
            "place": "fridge",
            "best_before": (now.date() + timedelta(days=LEFTOVER_DAYS)).isoformat()
            if part["product"].get("leftover")
            else None,
        }
        for part in thaw["parts"]
    ]


def names(thaw: dict[str, Any]) -> str:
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


def texts(thaw: dict[str, Any], now: datetime) -> tuple[str, str]:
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
        f"Haal uit de vriezer: {names(thaw)}",
        f"{', '.join(amounts)} voor {meal['name']}, "
        f"{_moment(meal['eaten_at'], now)}. {until}",
    )
