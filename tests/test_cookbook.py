"""Tests for products and recipes."""

from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
import voluptuous as vol

from custom_components.kookhulp.cookbook import SAVE_PRODUCT, SAVE_RECIPE, Cookbook
from custom_components.kookhulp.database import Database
from custom_components.kookhulp.validation import RefusedError


@pytest.fixture
def cookbook(tmp_path: Path) -> Iterator[Cookbook]:
    """Return an empty cookbook."""
    database = Database(tmp_path / "kookhulp.db")
    database.open()
    yield database.cookbook
    database.close()


def ingredient(product_id: str | None, **values: Any) -> dict[str, Any]:
    """Return an ingredient."""
    return {
        "product_id": product_id,
        "part_id": None,
        "amount": 1,
        "unit": "stuks",
        "note": "",
        "optional": False,
        **values,
    }


def recipe(
    key: str = "soep",
    base_rev: int = 0,
    new: dict[str, str] | None = None,
    **values: Any,
) -> dict[str, Any]:
    """Return a message that saves a recipe. New is a map of ids to names."""
    data: dict[str, Any] = vol.Schema(SAVE_RECIPE)(
        {
            "key": key,
            "base_rev": base_rev,
            "recipe": {
                "name": "Soep",
                "servings": 4,
                "minutes": 30,
                "method": "Koken",
                "source": "",
                "ingredients": [ingredient(product_id) for product_id in new or {}],
                **values,
            },
            "new_products": [
                {"id": product_id, "name": name, "unit": "stuks"}
                for product_id, name in (new or {}).items()
            ],
        }
    )
    return data


def product(
    key: str,
    name: str,
    base_rev: int = 0,
    new: dict[str, str] | None = None,
    **values: Any,
) -> dict[str, Any]:
    """Return a message that saves a product."""
    data: dict[str, Any] = vol.Schema(SAVE_PRODUCT)(
        {
            "key": key,
            "base_rev": base_rev,
            "product": {"name": name, "unit": "stuks", **values},
            "new_products": [
                {"id": product_id, "name": name, "unit": "stuks"}
                for product_id, name in (new or {}).items()
            ],
        }
    )
    return data


def refused(code: str) -> Any:
    """Expect a refusal with this code."""
    return pytest.raises(RefusedError, check=lambda err: err.code == code)


def test_save_and_read(cookbook: Cookbook) -> None:
    """Everything that was entered comes back."""
    ingredients = [
        ingredient("ui", amount=1.5, note="gesnipperd"),
        ingredient("zout", amount=None, unit="", optional=True),
    ]
    changes = cookbook.save_recipe(
        recipe(new={"ui": "Ui", "zout": "Zout"}, ingredients=ingredients), "rene"
    )
    assert cookbook.read() == changes
    [saved] = changes["recipes"]
    assert saved["ingredients"] == ingredients
    assert (saved["name"], saved["servings"], saved["minutes"]) == ("Soep", 4, 30)
    assert (saved["added_by"], saved["changed_by"]) == ("rene", "rene")


def test_second_save_does_not_wipe_out_the_first(cookbook: Cookbook) -> None:
    """Whoever saves second gets a message, and nothing changes."""
    [first] = cookbook.save_recipe(recipe(), "rene")["recipes"]
    [second] = cookbook.save_recipe(
        recipe(base_rev=first["rev"], name="Uiensoep"), "ander"
    )["recipes"]
    assert (second["added_by"], second["changed_by"]) == ("rene", "ander")

    with refused("conflict"):
        cookbook.save_recipe(
            recipe(base_rev=first["rev"], name="Preisoep", new={"p": "Prei"}), "rene"
        )
    assert cookbook.read() == {"products": [], "recipes": [second]}


def test_resend_after_lost_answer(cookbook: Cookbook) -> None:
    """The phone sends new product ids, because it does not know the first ones."""
    first = cookbook.save_recipe(recipe(new={"ui-1": "Ui"}), "rene")
    again = cookbook.save_recipe(recipe(new={"ui-2": "ui"}), "rene")
    assert again["recipes"] == first["recipes"]
    assert cookbook.read() == first


def test_new_product_that_exists_is_reused(cookbook: Cookbook) -> None:
    """Both phones can add the same product, also under another name."""
    cookbook.save_product(product("ui", "Ui", aliases=["Uien"]), "ander")
    changes = cookbook.save_recipe(recipe(new={"x": "uien"}), "rene")
    assert changes["products"] == []
    assert changes["recipes"][0]["ingredients"][0]["product_id"] == "ui"


def test_unknown_product_is_refused(cookbook: Cookbook) -> None:
    """A recipe cannot refer to nothing."""
    with refused("not_found"):
        cookbook.save_recipe(recipe(ingredients=[ingredient("weg")]), "rene")
    assert cookbook.read()["recipes"] == []


def test_aliases_and_substitutes(cookbook: Cookbook) -> None:
    """Rode ui can replace ui, but not the other way around."""
    changes = cookbook.save_product(
        product(
            "ui",
            "Ui",
            new={"rood": "Rode ui"},
            aliases=["Uien", "uien", "ui"],
            substitutes=["rood", "rood", "ui"],
            units=[{"name": "net", "amount": 10}],
        ),
        "rene",
    )
    products = {item["id"]: item for item in changes["products"]}
    assert products["ui"]["aliases"] == ["Uien"]
    assert products["ui"]["substitutes"] == ["rood"]
    assert products["ui"]["units"] == [{"name": "net", "amount": 10}]
    assert products["rood"]["substitutes"] == []


def test_name_leads_to_one_product(cookbook: Cookbook) -> None:
    """A name cannot be used again, not even as another name."""
    cookbook.save_product(product("ui", "Ui", aliases=["Uien"]), "rene")
    cookbook.save_product(product("prei", "Prei"), "rene")
    before = cookbook.read()
    for message in (
        product("x", "ui"),
        product("x", "UIEN"),
        product("x", "Sjalot", aliases=["prei"]),
        product("x", "Sjalot", new={"y": "Sjalot"}, substitutes=["y"]),
    ):
        with refused("name_taken"):
            cookbook.save_product(message, "rene")
    assert cookbook.read() == before


def test_remove_and_restore(cookbook: Cookbook) -> None:
    """A product stays for as long as a recipe needs it."""
    cookbook.save_recipe(recipe(new={"ui": "Ui"}), "rene")
    with refused("in_use"):
        cookbook.set_product_removed({"key": "ui", "removed": True}, "rene")

    cookbook.set_recipe_removed({"key": "soep", "removed": True}, "rene")
    cookbook.set_product_removed({"key": "ui", "removed": True}, "rene")
    assert cookbook.read() == {"products": [], "recipes": []}

    changes = cookbook.set_recipe_removed({"key": "soep", "removed": False}, "rene")
    assert [item["id"] for item in changes["products"]] == ["ui"]
    assert cookbook.read() == changes


def test_change_of_removed_recipe_is_refused(cookbook: Cookbook) -> None:
    """The other person removed it while it was being edited."""
    [saved] = cookbook.save_recipe(recipe(), "rene")["recipes"]
    cookbook.set_recipe_removed({"key": "soep", "removed": True}, "ander")
    with refused("conflict"):
        cookbook.save_recipe(recipe(base_rev=saved["rev"], name="Nieuw"), "rene")


def part(part_id: str, servings: float = 4) -> dict[str, Any]:
    """Return an ingredient that is another recipe."""
    return ingredient(None, part_id=part_id, amount=servings, unit="")


def test_recipe_in_a_recipe(cookbook: Cookbook) -> None:
    """A recipe that is part of another one cannot be removed."""
    cookbook.save_recipe(recipe("saus", new={"p1": "Tomaat"}), None)
    pasta = recipe("pasta", ingredients=[part("saus", 2.5)])
    [saved] = cookbook.save_recipe(pasta, None)["recipes"]
    assert saved["ingredients"] == [part("saus", 2.5)]
    # Sending it again changes nothing.
    assert cookbook.save_recipe(pasta, None)["recipes"] == [saved]

    with refused("in_use"):
        cookbook.set_recipe_removed({"key": "saus", "removed": True}, None)
    cookbook.set_recipe_removed({"key": "pasta", "removed": True}, None)
    cookbook.set_recipe_removed({"key": "saus", "removed": True}, None)
    cookbook.set_product_removed({"key": "p1", "removed": True}, None)
    changes = cookbook.set_recipe_removed({"key": "pasta", "removed": False}, None)
    assert {row["id"] for row in changes["recipes"]} == {"pasta", "saus"}
    assert [row["id"] for row in changes["products"]] == ["p1"]
    assert not any(row["removed"] for rows in changes.values() for row in rows)


def test_recipe_cannot_contain_itself(cookbook: Cookbook) -> None:
    """Also not by way of another recipe."""
    with refused("cycle"):
        cookbook.save_recipe(recipe("a", ingredients=[part("a")]), None)
    [first] = cookbook.save_recipe(recipe("a"), None)["recipes"]
    cookbook.save_recipe(recipe("b", ingredients=[part("a")]), None)
    cookbook.save_recipe(recipe("c", ingredients=[part("b")]), None)
    with refused("cycle"):
        cookbook.save_recipe(
            recipe("a", base_rev=first["rev"], ingredients=[part("c")]), None
        )
    with refused("not_found"):
        cookbook.save_recipe(recipe("d", ingredients=[part("weg")]), None)


def test_ingredient_is_a_product_or_a_recipe() -> None:
    """Not both, and not neither."""
    for wrong in (
        ingredient(None),
        ingredient("p1", part_id="saus"),
        {**part("saus"), "amount": None},
    ):
        with pytest.raises(vol.Invalid):
            recipe(ingredients=[wrong])


def test_tap_water(cookbook: Cookbook) -> None:
    """Water does not have to be bought, but the user can change that."""
    saved = cookbook.save_recipe(recipe(new={"w": "Water ", "u": "Ui"}), None)
    water, onion = sorted(saved["products"], key=lambda row: row["id"], reverse=True)
    assert water["always_there"]
    assert not onion["always_there"]
    # An app that does not know this field leaves it as it is.
    [water] = cookbook.save_product(
        product("w", "Water", water["rev"], unit="ml"), None
    )["products"]
    assert water["always_there"]
    [water] = cookbook.save_product(
        product("w", "Water", water["rev"], unit="ml", always_there=False), None
    )["products"]
    assert not water["always_there"]


def test_variant(cookbook: Cookbook) -> None:
    """A variant belongs to one main recipe, and stays when that is removed."""
    cookbook.save_recipe(recipe("biefstuk"), None)
    [variant] = cookbook.save_recipe(
        recipe("kip", name="Met kip", variant_of="biefstuk"), None
    )["recipes"]
    assert variant["variant_of"] == "biefstuk"
    # An app that does not know this field leaves it as it is.
    [variant] = cookbook.save_recipe(
        recipe("kip", variant["rev"], name="Met kipfilet"), None
    )["recipes"]
    assert variant["variant_of"] == "biefstuk"

    for key, main in (("tofu", "kip"), ("tofu", "tofu")):
        with refused("cycle"):
            cookbook.save_recipe(recipe(key, variant_of=main), None)
    cookbook.save_recipe(recipe("soep"), None)
    [main] = [row for row in cookbook.read()["recipes"] if row["id"] == "biefstuk"]
    with refused("cycle"):
        cookbook.save_recipe(recipe("biefstuk", main["rev"], variant_of="soep"), None)
    with refused("not_found"):
        cookbook.save_recipe(recipe("tofu", variant_of="weg"), None)

    cookbook.set_recipe_removed({"key": "biefstuk", "removed": True}, None)
    assert {row["id"] for row in cookbook.read()["recipes"]} == {"kip", "soep"}
    # It can still be changed, and copied into another variant.
    for key, rev in (("kip", variant["rev"]), ("tofu", 0)):
        change = recipe(key, rev, name="Anders", variant_of="biefstuk")
        [changed] = cookbook.save_recipe(change, None)["recipes"]
        assert changed["name"] == "Anders"


def test_kinds(cookbook: Cookbook) -> None:
    """A recipe is for dinner, unless someone says otherwise."""
    [old] = cookbook.save_recipe(recipe("taart"), None)["recipes"]
    assert old["kinds"] == ["dinner"]
    check = vol.Schema(SAVE_RECIPE)
    values = {"kinds": ["dessert", "lunch", "lunch"]}
    message = check({**recipe("taart", old["rev"], **values), "new_products": []})
    [changed] = cookbook.save_recipe(message, None)["recipes"]
    assert changed["kinds"] == ["lunch", "dessert"]
    # Sending it again changes nothing, and an older app leaves it as it is.
    assert cookbook.save_recipe(message, None)["recipes"] == [changed]
    older = recipe("taart", changed["rev"], name="Appeltaart")
    assert (
        cookbook.save_recipe(older, None)["recipes"][0]["kinds"]
        == values["kinds"][1::-1]
    )
    assert check(recipe("saus", kinds=["sauce"]))["recipe"]["kinds"] == ["sauce"]
    for kinds in ([], ["snack"]):
        with pytest.raises(vol.Invalid):
            check(recipe("taart", kinds=kinds))


def test_sauces_of_a_recipe(cookbook: Cookbook) -> None:
    """A recipe knows which sauces go with it."""
    cookbook.save_recipe(recipe("saus", kinds=["sauce"]), None)
    [dish] = cookbook.save_recipe(recipe("friet", sauces=["saus"]), None)["recipes"]
    assert dish["sauces"] == ["saus"]
    # An older app leaves them as they are.
    [older] = cookbook.save_recipe(recipe("friet", dish["rev"], name="Patat"), None)[
        "recipes"
    ]
    assert older["sauces"] == ["saus"]
    with refused("not_found"):
        cookbook.save_recipe(recipe("friet", older["rev"], sauces=["weg"]), None)
