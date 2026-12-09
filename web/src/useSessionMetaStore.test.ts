import { test } from "bun:test";
import assert from "node:assert/strict";

// Guard the hot selectors themselves: a list scan here runs once per
// mounted consumer for every store notification, including text deltas.
test("session metadata and context cue selectors use the indexed session lookup", async () => {
  for (const [file, names] of [
    ["useSessionMetaStore.ts", ["useSessionByIdFromList", "useRecoverableLiveWorker"]],
    ["useSessionContextCueController.ts", ["useSessionCueStoreState", "useSessionEntry", "useSessionOrTrashedEntry", "useSessionLinks"]],
  ] as const) {
    const source = await Bun.file(new URL(file, import.meta.url)).text();
    for (const name of names) {
      const start = source.indexOf(`export function ${name}(`);
      assert.ok(start >= 0, name);
      const body = source.slice(start).split("\nexport ")[0];
      assert.match(body, /sessionsById\.get\(sessionId\)/, name);
      assert.doesNotMatch(body, /\.sessions\.find\(/, name);
    }
  }
});
