import { test } from "bun:test";
import { assertEquals } from "../../../tools/test-assert.ts";
import {
  addressWithoutInputFocus,
  inputFocusHash,
  inputFocusTarget,
  withoutInputFocus,
} from "./inputFocusFragment";

test("parses the service worker's encoded #input=<child>:<request>", () => {
  // web/public/sw.js encodes the whole value; the request id is opaque.
  const hash = `#input=${encodeURIComponent("sess-17:perm:1&2 #x")}`;
  assertEquals(inputFocusTarget(hash), { child: "sess-17", request: "perm:1&2 #x" });
  assertEquals(inputFocusTarget(inputFocusHash("child", "apr-0123")), { child: "child", request: "apr-0123" });
  assertEquals(inputFocusTarget("#task=call%3Acall-1&input=child%3Ap1"), { child: "child", request: "p1" });
});

test("ignores fragments that name no input or a malformed one", () => {
  for (const hash of [
    "",
    "#",
    "#task=call%3Acall-1",
    "#drafts/abc",
    "#input=",
    "#input=child",
    "#input=%3Ap1",
    "#input=child%3A",
    "#input=bad%2Fchild%3Ap1",
    "#input=child%3A%E0%A4%A",
    `#input=child%3A${"x".repeat(513)}`,
    "#input=child%3Aa%0Ab",
  ]) {
    assertEquals(inputFocusTarget(hash), null, hash);
  }
});

test("clearing removes only input=, keeping task= and the rest in order", () => {
  assertEquals(withoutInputFocus("#input=child%3Ap1"), "");
  assertEquals(withoutInputFocus("#input=child%3Ap1&task=call%3Ac1"), "#task=call%3Ac1");
  assertEquals(withoutInputFocus("#task=call%3Ac1&input=child%3Ap1&x=1"), "#task=call%3Ac1&x=1");
  assertEquals(withoutInputFocus("#task=call%3Ac1"), "#task=call%3Ac1");
  assertEquals(
    addressWithoutInputFocus({ pathname: "/", search: "?x=1", hash: "#task=a&input=child%3Ap1" }),
    "/?x=1#task=a",
  );
  assertEquals(addressWithoutInputFocus({ pathname: "/", search: "", hash: "#input=child%3Ap1" }), "/");
  // Nothing to consume: leave the address alone.
  assertEquals(addressWithoutInputFocus({ pathname: "/", search: "", hash: "#task=a" }), null);
});
