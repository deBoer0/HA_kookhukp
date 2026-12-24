import { expect, test } from "vitest";
import cases from "../../tests/allocation_cases.json";
import { allocate, findThaws } from "./allocation";
import type { CookbookRows } from "./model";
import { toDay } from "./dates";

test.each(cases)("$name", ({ now, lines, thaws, lots, ...rows }) => {
  // The cases only have the fields that matter here.
  const cookbook = { ...rows, stock: lots, settings: [], weekly: [] } as unknown as CookbookRows;
  const ahead = cookbook.meals.filter((meal) => !meal.cooked && meal.date >= now.slice(0, 10));
  const allocated = [...allocate(ahead, cookbook)].map(([id, result]) => [
    id,
    result.map(({ needed, missing, takes }) => ({
      needed,
      missing,
      takes: takes.map(({ lot, amount }) => [lot.id, amount]),
    })),
  ]);
  expect(Object.fromEntries(allocated)).toEqual(lines);
  expect(
    findThaws(cookbook, new Date(now)).map(({ meal, latest, parts }) => ({
      meal: meal.id,
      latest: `${toDay(latest)}T${latest.toTimeString().slice(0, 5)}`,
      parts: parts.map(({ lot, amount }) => [lot.id, amount]),
    })),
  ).toEqual(thaws);
});
