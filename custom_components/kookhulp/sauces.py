"""Recognize recipes for a sauce by their name, for an update of the database."""

import re

# The name has to be that of the sauce itself, as in romige champignonsaus, pasta
# saus and tomatensaus met basilicum. Kip pindasaus and orzo met bieslooksaus are
# dishes. The last two names also are something to go with a meal.
_SAUCE = re.compile(
    r"""
    (?:[\w-]+e\ |honing\ )*
    (?:
        (?:[\w-]+\ )?saus
        | [\w-]+(?:saus|dressing)
        | dressing
        | kruidenboter(?:\ italiaans)?
        | basis[ -]?ragout
    )
    (?:\ (?:met|van|voor)\ .+)?
    """,
    re.VERBOSE | re.IGNORECASE,
)


def is_sauce(name: str) -> bool:
    """Return whether this is the name of a sauce."""
    return _SAUCE.fullmatch(" ".join(name.split())) is not None
