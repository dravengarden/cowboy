import { test } from "bun:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");

test("compaction checks use the paused presentation timeline", () => {
  const text = source("./transcript/useTranscriptPresentation.ts");
  for (const check of ["isCompactingTail", "isCompactionRequestTail", "isCompactionCompletionTail"]) {
    assert.ok(text.includes(`${check}(presentedTimeline)`));
    assert.ok(!text.includes(`${check}(timeline)`));
  }
});

test("history page commits events and cursor through one store update", () => {
  const text = source("./store/history.ts");
  const helper = text.slice(text.indexOf("function commitOlderPage"), text.indexOf("export function loadOlder"));
  assert.equal(helper.match(/setState\(/g)?.length, 1);
  assert.ok(helper.includes("setState({ ...rt.state, timelines, pagination })"));
  assert.equal(text.match(/commitOlderPage\(sessionId, data\)/g)?.length, 2);
});

test("detached viewport does not observe backfill rows", () => {
  assert.match(source("./transcript/useTranscriptHistoryPaging.ts"), /needsViewportBackfillObserver =\s*managesScrollHistory && refs\.followingLive/);
});

test("message eligibility shares indexed lookup", () => {
  assert.match(source("./useTranscriptAuxStore.ts"), /sessionsById\?\.get\(originSessionId\)/);
  assert.match(source("./useMessageActionsController.ts"), /return useForkEligible\(/);
});
