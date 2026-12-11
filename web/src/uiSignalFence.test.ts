import { test } from "bun:test";
import { assert, assertEquals } from "../../tools/test-assert.ts";
import { createSignalPageFence } from "./uiSignalFence";

test("a shared sign-out epoch ends old pages and excludes legacy spool adoption after relogin", () => {
  const values = new Map<string, string>();
  const storage = () => ({
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  });
  const first = createSignalPageFence(storage);
  const peer = createSignalPageFence(storage);
  assertEquals(first.epoch, peer.epoch);
  assert(first.current() && peer.current());
  const replacement = first.advance();
  assert(replacement !== undefined);
  assert(!peer.current());
  const next = createSignalPageFence(storage);
  assertEquals(next.epoch, replacement);
  assert(next.current() && !next.allowLegacy);
});
