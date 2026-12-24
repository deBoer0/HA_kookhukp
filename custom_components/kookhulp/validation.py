"""Checks that apply to all kinds of data."""

import voluptuous as vol

ID = vol.All(str, vol.Match(r"^[A-Za-z0-9-]{1,64}$"))
NAME = vol.All(str, vol.Strip, vol.Length(min=1, max=200))
