import { test } from "bun:test";
import { assertEquals } from "../../../tools/test-assert.ts";
import {
  diffCacheSizeForTest,
  invalidateDiffCache,
  loadCodeDiff,
} from "./diffCache.ts";

test("diff cache deduplicates adjacent prefetch and foreground loads", async () => {
  const originalFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = (() => {
    requests += 1;
    return Promise.resolve(
      new Response(
        JSON.stringify({
          apiVersion: 1,
          path: "src/a.ts",
          text: "@@ -1 +1 @@\n-old\n+new\n",
          added: 1,
          removed: 1,
          truncated: false,
        }),
        { status: 200 },
      ),
    );
  }) as typeof fetch;
  try {
    invalidateDiffCache();
    const first = loadCodeDiff("session", "src/a.ts", 6, true, "unstaged");
    const second = loadCodeDiff("session", "src/a.ts", 6, true, "unstaged");
    assertEquals(await first, await second);
    assertEquals(requests, 1);
    assertEquals(diffCacheSizeForTest(), 1);
    await loadCodeDiff(
      "session",
      "src/a.ts",
      6,
      true,
      "combined",
      "refs/heads/main",
    );
    await loadCodeDiff(
      "session",
      "src/a.ts",
      6,
      true,
      "combined",
      "refs/heads/release",
    );
    assertEquals(requests, 3);
    for (let index = 0; index < 12; index += 1) {
      await loadCodeDiff(
        "session",
        `src/${index}.ts`,
        6,
        true,
        "unstaged",
      );
    }
    assertEquals(requests, 15);
    assertEquals(diffCacheSizeForTest(), 12);
  } finally {
    invalidateDiffCache();
    globalThis.fetch = originalFetch;
  }
});

test("opening an oversized diff gives the caller its exact result without retaining a second owner", async () => {
  const originalFetch = globalThis.fetch;
  const text = "x".repeat(5 * 1024 * 1024);
  globalThis.fetch = (() => Promise.resolve(new Response(JSON.stringify({
    apiVersion: 1, path: "large", text, added: 1, removed: 0, truncated: false,
  })))) as typeof fetch;
  try {
    invalidateDiffCache();
    const result = await loadCodeDiff("session", "large", 6, true, "unstaged");
    assertEquals(result.text.length, text.length);
    assertEquals(diffCacheSizeForTest(), 0);
  } finally {
    invalidateDiffCache();
    globalThis.fetch = originalFetch;
  }
});

test("an invalidated failed request cannot remove the successor for the same diff", async () => {
  const originalFetch = globalThis.fetch;
  const oldRequest = Promise.withResolvers<Response>();
  const newRequest = Promise.withResolvers<Response>();
  const requests = [oldRequest, newRequest];
  globalThis.fetch = (() => requests.shift()!.promise) as typeof fetch;
  try {
    invalidateDiffCache();
    const before = loadCodeDiff("session", "same", 6, true, "unstaged");
    invalidateDiffCache("session");
    const after = loadCodeDiff("session", "same", 6, true, "unstaged");
    oldRequest.resolve(new Response(null, { status: 500 }));
    assertEquals(await before.then(() => "resolved", () => "failed"), "failed");
    newRequest.resolve(new Response(JSON.stringify({
      apiVersion: 1, path: "same", text: "second", added: 1, removed: 0, truncated: false,
    })));
    assertEquals((await after).text, "second");
    assertEquals(await loadCodeDiff("session", "same", 6, true, "unstaged"), await after);
  } finally {
    invalidateDiffCache();
    globalThis.fetch = originalFetch;
  }
});
