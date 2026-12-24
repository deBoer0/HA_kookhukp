"""How much a teaspoon of something weighs.

Recipes measure spices in spoons, but shops sell them in grams. These are only
estimates of level spoons, to start with; the user can change the weight.
"""

import re

_GRAMS_PER_TEASPOON = {
    # Dried leaves.
    "basilicum": 1,
    "bieslook": 0.3,
    "dille": 1,
    "dragon": 0.8,
    "marjolein": 0.7,
    "munt": 0.8,
    "oregano": 1.2,
    "peterselie": 0.6,
    "rozemarijn": 1.2,
    "salie": 0.7,
    "tijm": 1.2,
    "kruiden": 1.5,
    # Ground, or seeds.
    "anijs": 2.1,
    "bouillonpoeder": 3,
    "chilivlokken": 1.8,
    "djinten": 2.1,
    "garam masala": 2,
    "gehaktkruiden": 2.3,
    "kaneel": 2.6,
    "kardemom": 2,
    "kerrie": 2,
    "ketoembar": 1.8,
    "koekkruiden": 2.3,
    "koenjit": 3,
    "komijn": 2.1,
    "komijnzaad": 2.1,
    "koriander": 1.8,
    "korianderzaad": 1.8,
    "kruidnagel": 2.1,
    "kurkuma": 3,
    "laos": 1.8,
    "lijnzaad": 3.4,
    "maanzaad": 2.8,
    "mosterdzaad": 3.3,
    "nootmuskaat": 2.2,
    "peper": 2.3,
    "piment": 2,
    "poeder": 2.5,
    "knoflookpoeder": 3.1,
    "gemberpoeder": 1.8,
    "ras el hanout": 2.3,
    "sesamzaad": 3,
    "speculaaskruiden": 2.3,
    "sumak": 2.3,
    "venkelzaad": 2,
    "zout": 6,
    # For baking.
    "bakpoeder": 4.6,
    "bloem": 2.7,
    "cacao": 2.7,
    "custardpoeder": 2.7,
    "gist": 3,
    "maizena": 2.7,
    "maïzena": 2.7,
    "meel": 2.7,
    "poedersuiker": 2.5,
    "suiker": 4,
    "zuiveringszout": 4.6,
    # Not dry, but also sold by weight.
    "boter": 4.7,
    "honing": 7,
    "margarine": 4.7,
    "mosterd": 5,
    "pindakaas": 5.3,
    "tomatenpuree": 5.5,
}
# The most precise name first: knoflookpoeder and not poeder. A name can be the
# end of a word, as in tarwebloem, but not the start of it: bloemkool.
_NAMES = [
    (re.compile(rf"{re.escape(name)}\b"), grams)
    for name, grams in sorted(
        _GRAMS_PER_TEASPOON.items(), key=lambda item: len(item[0]), reverse=True
    )
]


def teaspoon_of(name: str) -> float | None:
    """Return the grams in a teaspoon, or None if we do not know the product."""
    # In "tonijn met peper" the pepper is not what it is about.
    product = re.split(r"\b(?:met|in|zonder)\b", name.casefold())[0]
    return next((grams for name, grams in _NAMES if name.search(product)), None)
