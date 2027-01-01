"""Get a page from a website, for a recipe on it.

The app finds the recipe in it: frontend/src/webpage.ts. A browser does not let a page
read other sites, so that is why Home Assistant has to get it.
"""

from __future__ import annotations

import asyncio
import base64
from ipaddress import ip_address
import socket
from typing import Any

import aiohttp
from aiohttp.abc import AbstractResolver, ResolveResult
from aiohttp.resolver import ThreadedResolver
from homeassistant.util.ssl import get_default_context
import voluptuous as vol
from yarl import URL

from .validation import RefusedError

URL_TEXT = vol.All(str, vol.Strip, vol.Length(min=1, max=2000))

MAX_SIZE = 5_000_000
_MAX_REDIRECTS = 8
_TIMEOUT = aiohttp.ClientTimeout(total=25, connect=10)
_HEADERS = {
    "User-Agent": "Mozilla/5.0 (compatible; Kookhulp)",
    "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
    "Accept-Language": "nl,en;q=0.7",
}


def is_public(address: str) -> bool:
    """Return whether this is an address on the internet, and not in this house."""
    try:
        ip = ip_address(address.partition("%")[0])
    except ValueError:
        return False
    # An address of version 4 can be inside one of version 6.
    ip = getattr(ip, "ipv4_mapped", None) or ip
    return ip.is_global and not ip.is_multicast


class PublicResolver(AbstractResolver):
    """Only find servers on the internet.

    Whoever can use the app must not be able to reach a router or another device with
    it. Checking here, and not before, also covers redirects and names that change.
    """

    def __init__(self) -> None:
        """Initialize."""
        self._resolver = ThreadedResolver()

    async def resolve(
        self, host: str, port: int = 0, family: socket.AddressFamily = socket.AF_INET
    ) -> list[ResolveResult]:
        """Return the addresses of a server."""
        found = await self._resolver.resolve(host, port, family)
        public = [row for row in found if is_public(row["host"])]
        if not public:
            raise OSError(None, "Not on the internet")
        return public

    async def close(self) -> None:
        """Close the resolver."""
        await self._resolver.close()


def _check_url(text: str | URL) -> URL:
    """Return the address of a page, or refuse it."""
    try:
        url = URL(text)
        if url.scheme == "http":
            url = url.with_scheme("https").with_port(None)
        # aiohttp does not look up what is an address already. This is stricter: no
        # site with recipes has only a number.
        allowed = (
            url.scheme == "https"
            and url.port == 443
            and url.user is None
            and "." in (url.host or "")
            and not (url.host or "").replace(".", "").isdigit()
            and ":" not in (url.host or "")
        )
    except ValueError:
        allowed = False
    if not allowed:
        raise RefusedError("page_unreachable", "This is not the address of a website")
    return url


async def async_read_page(text: str) -> dict[str, Any]:
    """Return the page at this address."""
    url = _check_url(text)
    connector = aiohttp.TCPConnector(
        resolver=PublicResolver(), ssl=get_default_context()
    )
    try:
        async with aiohttp.ClientSession(
            connector=connector, timeout=_TIMEOUT, headers=_HEADERS
        ) as session:
            return await _async_get(session, url)
    except (aiohttp.ClientError, TimeoutError, OSError, ValueError) as err:
        raise RefusedError("page_unreachable", "The site does not answer") from err


async def _async_get(session: aiohttp.ClientSession, url: URL) -> dict[str, Any]:
    for _ in range(_MAX_REDIRECTS):
        # Not by itself, because every address has to be checked.
        async with session.get(url, allow_redirects=False) as response:
            if response.status in (301, 302, 303, 307, 308):
                target = url.join(URL(response.headers.get("Location", "")))
                url = _check_url(target)
                continue
            if response.status in (404, 410):
                raise RefusedError("page_missing", "This page does not exist")
            if response.status in (401, 402, 403, 405, 406, 429, 451, 503):
                raise RefusedError("page_blocked", "The site refuses this")
            if response.status != 200:
                raise RefusedError("page_unreachable", "The site has a problem")
            body = bytearray()
            async for chunk in response.content.iter_chunked(65536):
                body += chunk
                if len(body) > MAX_SIZE:
                    raise RefusedError("no_recipe", "This is too long for a recipe")
            content_type = response.headers.get("Content-Type", "")
            encoded = await asyncio.to_thread(base64.b64encode, bytes(body))
            return {"body": encoded.decode(), "content_type": content_type}
    raise RefusedError("page_unreachable", "The site keeps sending us on")
