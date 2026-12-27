import { expect, test } from "vitest";
import { toggleKind } from "./model";

test("a recipe can be for more than one meal, in the order of the day", () => {
  expect(toggleKind(["dinner"], "lunch")).toEqual(["lunch", "dinner"]);
  expect(toggleKind(["lunch", "dinner"], "dinner")).toEqual(["lunch"]);
});

test("a sauce is not a meal", () => {
  expect(toggleKind(["lunch", "dinner"], "sauce")).toEqual(["sauce"]);
  expect(toggleKind(["sauce"], "dinner")).toEqual(["dinner"]);
  expect(toggleKind(["sauce"], "sauce")).toEqual([]);
});
