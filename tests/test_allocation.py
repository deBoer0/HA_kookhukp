"""Tests for dividing the stock. The app runs the same cases."""

from datetime import datetime
import json
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import pytest

from custom_components.kookhulp.allocation import allocate, find_thaws

CASES = json.loads(Path(__file__).with_name("allocation_cases.json").read_text())
TIMES = {"breakfast": "08:00", "lunch": "12:30", "dinner": "18:00"}
ZONE = ZoneInfo("Europe/Amsterdam")


@pytest.mark.parametrize("case", CASES, ids=lambda case: case["name"])
def test_case(case: dict[str, Any]) -> None:
    """The stock goes where it is needed first."""
    now = datetime.fromisoformat(case["now"]).replace(tzinfo=ZONE)
    ahead = [
        meal
        for meal in case["meals"]
        if not meal["cooked"] and meal["date"] >= case["now"][:10]
    ]
    allocated = allocate(ahead, case["recipes"], case["products"], case["lots"])
    assert {
        key: [
            {
                "needed": line["needed"],
                "missing": line["missing"],
                "takes": [
                    [take["lot"]["id"], take["amount"]] for take in line["takes"]
                ],
            }
            for line in lines
        ]
        for key, lines in allocated.items()
    } == case["lines"]

    data = {**case, "stock": case["lots"]}
    assert [
        {
            "meal": thaw["meal"]["id"],
            "latest": thaw["latest"].strftime("%Y-%m-%dT%H:%M"),
            "parts": [[part["lot"]["id"], part["amount"]] for part in thaw["parts"]],
        }
        for thaw in find_thaws(data, TIMES, now)
    ] == case["thaws"]


def test_summer_time() -> None:
    """Meat does not thaw faster in the night in which the clock goes forward."""
    case = next(case for case in CASES if case["thaws"])
    meals = [{**case["meals"][0], "date": "2027-03-28"}]
    now = datetime(2027, 3, 27, 12, tzinfo=ZONE)
    [thaw] = find_thaws({**case, "meals": meals, "stock": case["lots"]}, TIMES, now)
    assert thaw["latest"].strftime("%d %H:%M") == "27 21:00"
