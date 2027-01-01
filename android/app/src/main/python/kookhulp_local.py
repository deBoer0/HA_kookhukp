"""Kookhulp for one phone, without Home Assistant.

The phone calls handle() for what the app asks, thawed() for the button on a
reminder, check() when an alarm goes off, and backup() and restore() for a copy of
everything. Each of them answers with JSON, which also says which notifications to
show or take away, and when to call check() again. The phone makes sure that only one
call runs at a time.
"""

from datetime import datetime
import json
import logging
from pathlib import Path
import shutil
import sqlite3
from typing import Any
from zoneinfo import ZoneInfo

import voluptuous as vol

from custom_components.kookhulp.allocation import find_thaws
from custom_components.kookhulp.commands import (
    CHANGES,
    SERVINGS,
    all_kinds,
    read_all,
)
from custom_components.kookhulp.database import SCHEMA_VERSION, Database
from custom_components.kookhulp.reminders import (
    last_reminder,
    names,
    next_moment,
    texts,
    thaw_ops,
)
from custom_components.kookhulp.settings import (
    CONF_SERVINGS,
    DEFAULT_TIMES,
    Settings,
)
from custom_components.kookhulp.validation import Changes, RefusedError

_LOGGER = logging.getLogger(__name__)

_TIME = vol.All(str, vol.Match(r"^([01]\d|2[0-3]):[0-5]\d$"))
_SAVE_SETTINGS = {
    vol.Optional(CONF_SERVINGS): vol.Any(None, SERVINGS),
    **{vol.Optional(key): _TIME for key in DEFAULT_TIMES},
}
_COMMANDS = {
    f"kookhulp/{name}": (vol.Schema({"type": str, **schema}), change)
    for name, schema, change in CHANGES
}
_SCHEMA = """
CREATE TABLE IF NOT EXISTS local_setting (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
)
"""


class Local:
    """The database on this phone, with its reminders."""

    def __init__(self, path: str) -> None:
        """Open the database."""
        self._database = Database(Path(path))
        self._open()

    def _open(self) -> None:
        self._database.open()
        self._database.conn.execute(_SCHEMA)

    def close(self) -> None:
        """Close the database."""
        self._database.close()

    def handle(self, message: str, zone: str) -> str:
        """Answer a question of the app."""
        now = _now(zone)
        # First what was due before this change, in case the alarm is late.
        show = self._due(now)
        answer: dict[str, Any]
        try:
            answer = {"result": self._answer(json.loads(message))}
        except RefusedError as err:
            answer = {"error": err.code}
        except vol.Invalid as err:
            _LOGGER.warning("Refused: %s", err)
            answer = {"error": "invalid_format"}
        return self._reply(now, show, answer)

    def check(self, zone: str) -> str:
        """Return the reminders that are due."""
        now = _now(zone)
        return self._reply(now, self._due(now), {})

    def thawed(self, meal_id: str, zone: str) -> str:
        """Move what a meal needs from the freezer to the refrigerator."""
        now = _now(zone)
        show = [row for row in self._due(now) if row["meal_id"] != meal_id]
        thaw = next(
            (thaw for thaw in self._thaws(now) if thaw["meal"]["id"] == meal_id), None
        )
        changes: Changes = {}
        if thaw is None:
            title, text = "Al geregeld", "Hier hoeft niets meer voor te ontdooien."
        else:
            ops = thaw_ops(thaw, now)
            changes = self._database.apply_shopping_ops(ops, None)[0]
            title, text = "Geregeld", f"{names(thaw)} ligt nu in de koelkast."
        # This takes the place of the reminder, so that does not have to go.
        self._save("shown", [key for key in self._load("shown", []) if key != meal_id])
        show.append({"meal_id": meal_id, "title": title, "text": text, "button": False})
        return self._reply(now, show, {"changes": all_kinds(changes)})

    def backup(self, path: str, zone: str) -> str:
        """Write a copy of everything to a file that does not exist yet."""
        now = _now(zone)
        show = self._due(now)
        self._database.conn.execute("VACUUM INTO ?", (path,))
        return self._reply(now, show, {"result": True})

    def restore(self, path: str, zone: str) -> str:
        """Use such a copy instead of what is here now."""
        now = _now(zone)
        if problem := _problem_with(path):
            return self._reply(now, self._due(now), {"error": problem})
        # The notifications of now are about other meals.
        clear = self._load("shown", [])
        current = self._database.path
        before = current.with_name("before-restore.db")
        self._database.close()
        try:
            shutil.copyfile(current, before)
            # A phone that stops halfway still has one of the two.
            incoming = current.with_name("restore.tmp")
            shutil.copyfile(path, incoming)
            incoming.replace(current)
            self._open()
        except sqlite3.Error, OSError:
            _LOGGER.exception("Cannot use this backup")
            self._database.close()
            if before.exists():
                before.replace(current)
            self._open()
            return self._reply(now, self._due(now), {"error": "invalid_backup"})
        before.unlink(missing_ok=True)
        # What was due when the copy was made is long over.
        self._save("checked_at", now.timestamp())
        self._save("shown", [])
        reply = json.loads(self._reply(now, [], {"result": True}))
        return json.dumps({**reply, "clear": clear})

    def _answer(self, message: dict[str, Any]) -> Any:
        kind = message.get("type")
        if kind == "kookhulp/shopping/subscribe":
            return read_all(self._database, self._settings)
        if kind == "kookhulp/shopping/apply":
            changes, rejected = self._database.apply_shopping_ops(message["ops"], None)
            return {**changes, "rejected": rejected}
        if kind == "kookhulp/settings/save":
            values = vol.Schema({"type": str, **_SAVE_SETTINGS})(message)
            del values["type"]
            self._save("options", {**self._load("options", {}), **values})
            return all_kinds({"settings": [self._settings.as_row()]})
        if kind not in _COMMANDS:
            raise vol.Invalid("unknown type")
        schema, change = _COMMANDS[kind]
        return all_kinds(change(self._database, schema(message), None))

    @property
    def _settings(self) -> Settings:
        return Settings.from_options(self._load("options", {}))

    def _thaws(self, now: datetime) -> list[dict[str, Any]]:
        settings = self._settings
        data = read_all(self._database, settings)
        return find_thaws(data, settings.meal_times, now)

    def _due(self, now: datetime) -> list[dict[str, Any]]:
        """Return the reminders since the last time that this was called.

        A phone that was off in the meantime still shows them, as long as the meal is
        ahead. However many moments have passed, each meal comes only once.
        """
        checked = self._load("checked_at", None)
        self._save("checked_at", now.timestamp())
        # After a correction of the clock it can be later than now.
        if checked is None or checked >= now.timestamp():
            return []
        since = datetime.fromtimestamp(checked, now.tzinfo)
        settings = self._settings
        usual_passed = _next_usual(since, settings) <= now
        following = next_moment(now, settings.remind_at)
        due = [
            thaw
            for thaw in self._thaws(now)
            if (usual_passed and thaw["latest"] < following)
            or since < last_reminder(thaw["latest"], settings) <= now
        ]
        shown = [*self._load("shown", []), *(thaw["meal"]["id"] for thaw in due)]
        self._save("shown", list(dict.fromkeys(shown)))
        return [
            {"meal_id": thaw["meal"]["id"], "title": title, "text": text}
            | {"button": True}
            for thaw in due
            for title, text in [texts(thaw, now)]
        ]

    def _reply(
        self, now: datetime, show: list[dict[str, Any]], answer: dict[str, Any]
    ) -> str:
        """Add what the phone has to do, now and later."""
        thaws = self._thaws(now)
        ahead = {thaw["meal"]["id"] for thaw in thaws}
        shown = self._load("shown", [])
        clear = [meal_id for meal_id in shown if meal_id not in ahead]
        if clear:
            self._save("shown", [key for key in shown if key in ahead])
        settings = self._settings
        moments = [last_reminder(thaw["latest"], settings) for thaw in thaws]
        if thaws:
            moments.append(_next_usual(now, settings))
        following = min((moment for moment in moments if moment > now), default=None)
        return json.dumps(
            {
                **answer,
                "show": [
                    row for row in show if not row["button"] or row["meal_id"] in ahead
                ],
                "clear": clear,
                # In milliseconds, or null if there is nothing in the freezer to wait
                # for. Any change of that comes through here.
                "next_check": following and round(following.timestamp() * 1000),
            }
        )

    def _load(self, key: str, default: Any) -> Any:
        row = self._database.conn.execute(
            "SELECT value FROM local_setting WHERE key = ?", (key,)
        ).fetchone()
        return default if row is None else json.loads(row["value"])

    def _save(self, key: str, value: Any) -> None:
        self._database.conn.execute(
            "INSERT INTO local_setting VALUES (?, ?) "
            "ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            (key, json.dumps(value)),
        )


def _problem_with(path: str) -> str | None:
    """Return why this file cannot be used as a backup."""
    try:
        conn = sqlite3.connect(f"{Path(path).as_uri()}?mode=ro", uri=True)
        try:
            version = conn.execute("PRAGMA user_version").fetchone()[0]
            kinds = dict(conn.execute("SELECT name, type FROM sqlite_schema"))
            intact = conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        finally:
            conn.close()
    except sqlite3.Error:
        return "invalid_backup"
    tables = {"meta", "shopping_item", "recipe", "meal"}
    # Version 4 is the first with everything in tables that the app knows.
    if not intact or version < 4 or not tables <= kinds.keys():
        return "invalid_backup"
    # We never make these, and they would run along with every change.
    if {"trigger", "view"} & set(kinds.values()):
        return "invalid_backup"
    return "newer_backup" if version > SCHEMA_VERSION else None


def _now(zone: str) -> datetime:
    return datetime.now(ZoneInfo(zone))


def _next_usual(now: datetime, settings: Settings) -> datetime:
    """Return the next of the two moments in the evening, after now."""
    return min(
        next_moment(now, settings.remind_at),
        next_moment(now, settings.remind_again_at),
    )
