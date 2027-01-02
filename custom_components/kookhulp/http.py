"""Serve the files of the app."""

import hashlib
import mimetypes
from pathlib import Path

from aiohttp import web
from homeassistant.components.http import HomeAssistantView

from .const import APP_URL

APP_DIR = Path(__file__).parent / "app"

_TEXT = (".css", ".html", ".js", ".svg", ".webmanifest")
_CONTENT_TYPES = {
    ".js": "text/javascript",
    ".wasm": "application/wasm",
    ".webmanifest": "application/manifest+json",
}


def load_app_files() -> dict[str, bytes]:
    """Read all files of the app. They are small and rarely change."""
    return {
        path.relative_to(APP_DIR).as_posix(): path.read_bytes()
        for path in APP_DIR.rglob("*")
        if path.is_file()
    }


class AppView(HomeAssistantView):
    """Serve the app.

    There is no login on these files: they contain no data, and the phone has
    to be able to load them before the user has logged in.
    """

    url = APP_URL + "/{path:.*}"
    extra_urls = [APP_URL]
    name = "kookhulp:app"
    requires_auth = False

    def __init__(self, files: dict[str, bytes]) -> None:
        """Initialize."""
        self._files = files

    @property
    def panel_url(self) -> str:
        """Return the address of the panel, which changes with its contents."""
        version = hashlib.sha256(self._files["panel.js"]).hexdigest()[:12]
        return f"{APP_URL}/panel.js?v={version}"

    async def get(self, request: web.Request, path: str | None = None) -> web.Response:
        """Return a file."""
        if path is None:
            raise web.HTTPFound(f"{APP_URL}/")
        path = path or "index.html"
        if (body := self._files.get(path)) is None:
            raise web.HTTPNotFound

        suffix = Path(path).suffix
        content_type = (
            _CONTENT_TYPES.get(suffix)
            or mimetypes.guess_type(path)[0]
            or "application/octet-stream"
        )
        # Files in assets/ have a hash in their name, so they never change.
        cache = (
            "public, max-age=31536000, immutable"
            if path.startswith("assets/")
            else "no-cache"
        )
        response = web.Response(
            body=body, content_type=content_type, headers={"Cache-Control": cache}
        )
        if suffix in _TEXT:
            response.charset = "utf-8"
        if suffix in (*_TEXT, ".wasm"):
            response.enable_compression()
        return response
