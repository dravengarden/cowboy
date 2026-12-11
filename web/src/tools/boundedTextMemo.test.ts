import { test } from "bun:test";
import { assertEquals, assertStrictEquals } from "../../../tools/test-assert";
import { BoundedTextMemo } from "./boundedTextMemo";

test("display memo counts keys and derived text and preserves hot entries", () => {
  const cache = new BoundedTextMemo<object>(4, 16);
  const a = {};
  const b = {};
  cache.set("a", a, 4);
  cache.set("b", b, 4);
  assertStrictEquals(cache.get("a"), a);
  cache.set("c", {}, 4);
  assertEquals(cache.get("b"), undefined);
  assertStrictEquals(cache.get("a"), a);
  cache.set("too-long-by-itself", {});
  assertEquals(cache.get("too-long-by-itself"), undefined);
});

test("late display completion cannot restore an evicted promise or reweight its replacement", () => {
  const cache = new BoundedTextMemo<Promise<null>>(2, 32);
  const old = Promise.resolve(null);
  const replacement = Promise.resolve(null);
  const hot = Promise.resolve(null);
  cache.set("a", old);
  cache.set("b", Promise.resolve(null));
  cache.set("c", hot);
  cache.reweight("a", old, 100);
  assertEquals(cache.get("a"), undefined);
  cache.set("a", replacement);
  cache.reweight("a", old, 100);
  assertStrictEquals(cache.get("a"), replacement);
  cache.reweight("a", replacement, 100);
  assertEquals(cache.get("a"), undefined);
  assertStrictEquals(cache.get("c"), hot);
});

test("completed display text counts toward the budget without refreshing recency", () => {
  const cache = new BoundedTextMemo<object>(3, 12);
  const a = {};
  const b = {};
  cache.set("a", a);
  cache.set("b", b);
  cache.reweight("a", a, 8);
  cache.set("c", {});
  assertEquals(cache.get("a"), undefined);
  assertStrictEquals(cache.get("b"), b);
});
