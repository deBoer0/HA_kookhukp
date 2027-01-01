"""Tests for getting a page from a website."""

import base64
from collections.abc import AsyncIterator
from typing import Any

from aiohttp import web
from aiohttp.test_utils import TestServer
from homeassistant.core import HomeAssistant
import pytest
from pytest_homeassistant_custom_component.common import MockConfigEntry
from pytest_homeassistant_custom_component.typing import WebSocketGenerator
from yarl import URL

from custom_components.kookhulp import webpage
from custom_components.kookhulp.validation import RefusedError


async def handle(request: web.Request) -> web.Response:
    """Answer like a site does."""
    match request.path:
        case "/soep":
            assert "Kookhulp" in request.headers["User-Agent"]
            return web.Response(body="crème".encode(), content_type="text/html")
        case "/oud":
            raise web.HTTPMovedPermanently("/soep")
        case "/rond":
            raise web.HTTPFound("/rond")
        case "/router":
            raise web.HTTPFound("https://192.168.1.1/")
        case "/lang":
            return web.Response(body=b"x" * (webpage.MAX_SIZE + 1))
        case "/verboden":
            raise web.HTTPForbidden
        case "/kapot":
            raise web.HTTPInternalServerError
    raise web.HTTPNotFound


@pytest.fixture
async def site(
    socket_enabled: None, monkeypatch: pytest.MonkeyPatch
) -> AsyncIterator[str]:
    """Return the address of a site, for which the rules do not apply."""
    app = web.Application()
    app.router.add_get("/{path:.*}", handle)
    server = TestServer(app)
    await server.start_server()
    check = webpage._check_url

    def check_url(text: str | URL) -> URL:
        url = URL(text)
        return url if url.port == server.port else check(url)

    monkeypatch.setattr(webpage, "_check_url", check_url)
    yield str(server.make_url("")).rstrip("/")
    await server.close()


async def test_read_page(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    hass_ws_client: WebSocketGenerator,
    site: str,
) -> None:
    """The app gets the page as it is, also after a redirect."""
    client = await hass_ws_client(hass)

    async def read(path: str) -> dict[str, Any]:
        await client.send_json_auto_id(
            {"type": "kookhulp/page/read", "url": site + path}
        )
        answer: dict[str, Any] = await client.receive_json()
        return answer

    for path in ("/soep", "/oud"):
        result = (await read(path))["result"]
        assert base64.b64decode(result["body"]).decode() == "crème"
        assert result["content_type"].startswith("text/html")
    for path, code in {
        "/weg": "page_missing",
        "/verboden": "page_blocked",
        "/kapot": "page_unreachable",
        "/rond": "page_unreachable",
        "/router": "page_unreachable",
        "/lang": "no_recipe",
    }.items():
        assert (await read(path))["error"]["code"] == code, path


@pytest.mark.parametrize(
    "url",
    [
        "http://192.168.1.1:8123/",
        "https://192.168.1.1/",
        "https://[::1]/",
        "https://localhost/",
        "https://ah.nl:8123/",
        "https://naam:geheim@ah.nl/",
        "file:///etc/passwd",
        "https://[",
        "soep",
    ],
)
async def test_refuse_other_addresses(url: str) -> None:
    """Only the normal address of a website is allowed."""
    with pytest.raises(RefusedError) as err:
        await webpage.async_read_page(url)
    assert err.value.code == "page_unreachable"


async def test_refuse_names_in_this_house(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A name on the internet can lead to a device in this house."""

    async def resolve(*_: Any) -> list[dict[str, Any]]:
        return [{"host": "192.168.1.1"}, {"host": "fe80::1%eth0"}]

    resolver = webpage.PublicResolver()
    monkeypatch.setattr(resolver._resolver, "resolve", resolve)
    with pytest.raises(OSError, match="Not on the internet"):
        await resolver.resolve("router.example.com", 443)


@pytest.mark.parametrize(
    ("address", "public"),
    [
        ("104.18.2.3", True),
        ("2606:4700::1", True),
        ("10.0.0.1", False),
        ("127.0.0.1", False),
        ("169.254.1.1", False),
        ("::ffff:192.168.1.1", False),
        ("fd00::1", False),
        ("iets", False),
    ],
)
def test_is_public(address: str, public: bool) -> None:
    """Addresses in this house are not public."""
    assert webpage.is_public(address) is public


def test_http_becomes_https() -> None:
    """Old links still work."""
    assert str(webpage._check_url("http://ah.nl/r/1")) == "https://ah.nl/r/1"
