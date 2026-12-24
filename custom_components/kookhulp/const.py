"""Constants for Kookhulp."""

DOMAIN = "kookhulp"

# The app itself. This differs from the panel path, because Home Assistant
# serves its own page on the path of a panel.
APP_URL = "/kookhulp-app"
PANEL_URL_PATH = "kookhulp"

SIGNAL_SHOPPING_CHANGED = f"{DOMAIN}_shopping_changed"
