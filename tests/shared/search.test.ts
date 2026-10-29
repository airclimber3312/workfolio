import { expect, it } from "vitest";
import { matchesSearch, searchTerms } from "../../shared/search";
import { matchesTaggedSearch } from "../../shared/tags";

it("requires all words in any order across fields, ignoring case and extra whitespace", () => {
  expect(matchesSearch("  SENIOR full\tstack  ", ["Full-stack engineer", "Senior team"])).toBe(true);
  expect(matchesSearch("senior full stack", ["Senior backend engineer"])).toBe(false);
  expect(matchesSearch("stack senior full", ["Senior full stack"])).toBe(true);
  expect(matchesSearch(" \n ", [])).toBe(true);
  expect(searchTerms("Full FULL stack")).toEqual(["full", "stack"]);
});

it("treats punctuation literally and preserves exact tag filters", () => {
  expect(matchesSearch("C++ .NET", [".NET and C++"])).toBe(true);
  expect(matchesSearch("a.*b", ["axb"])).toBe(false);
  expect(matchesTaggedSearch("stack senior #WORK", ["Senior full-stack"], ["work"])).toBe(true);
  expect(matchesTaggedSearch("stack #work", ["Full stack"], ["workshop"])).toBe(false);
});
