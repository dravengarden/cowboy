import { test, expect } from "bun:test";
import { parseFuzzyQuery } from "./fuzzyQuery";

test("scope prefixes and extended operators", () => {
  for (const [prefix, scope] of Object.entries({
    ">": "command",
    "@": "session",
    "#": "doc",
    ":": "setting",
    "/": "file",
  })) {
    expect(parseFuzzyQuery(prefix + "foo").scope).toBe(scope);
  }
  const query = parseFuzzyQuery(
    "@^Cow | 'cat end$ !bad !^old !'no !last$ p:codex m:hawk a:x f:work is:running k:session unknown:x",
  );
  expect(query.terms.map((t) => t.kind)).toEqual([
    "prefix",
    "or",
    "exact",
    "suffix",
    "negate",
    "negate",
    "negate",
    "negate",
    "facet",
    "facet",
    "facet",
    "facet",
    "facet",
    "facet",
    "term",
  ]);
  expect(query.groups[0]?.map((t) => t.value)).toEqual(["Cow", "cat"]);
  expect(query.terms[0]?.caseSensitive).toBe(true);
  expect(query.terms[2]?.caseSensitive).toBe(false);
  expect(query.terms.slice(8, 14).map((t) => t.key)).toEqual([
    "provider",
    "machine",
    "account",
    "folder",
    "status",
    "kind",
  ]);
});
