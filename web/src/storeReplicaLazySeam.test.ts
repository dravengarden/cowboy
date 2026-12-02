import { test } from "bun:test";
import { readFile } from "node:fs/promises";
import { assert, assertEquals } from "../../tools/test-assert.ts";

test("store/replica registerSync evaluates rt.ops.commitSessions lazily instead of capturing undefined at module init", async () => {
  const src = await readFile(new URL("./store/replica.ts", import.meta.url), "utf8");
  assertEquals(src.includes("onChange: () => void = rt.ops.commitSessions,"), false);
  assert(src.includes("onChange: () => void = () => rt.ops.commitSessions(),"));
});

test("browserDevice resolves globalThis.CowboyDeviceProof dynamically per call", async () => {
  const src = await readFile(new URL("./browserDevice.ts", import.meta.url), "utf8");
  assertEquals(src.includes("const device = (globalThis"), false);
  assert(src.includes("function device(): BrowserDevice"));
});
