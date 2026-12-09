import { test } from "bun:test";
import { strict as assert } from "node:assert";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SurfaceProvider } from "../surface/SurfaceProfile";
import { BrowserProductTheme } from "../browserProductTheme";
import type { TaskRow } from "../api/sessionTasks";
import { EMPTY_TRANSCRIPT } from "../observedTranscript";
import { TaskResultReader } from "./TaskResultReader";
import { observedRow, observedSnapshot } from "./observedTaskFixture.test-support";
import { mergeUnifiedTasks } from "./unifiedTasks";

function renderObserved(extra: Partial<TaskRow> = {}): string {
  const task = mergeUnifiedTasks([], observedSnapshot(observedRow(extra)))[0]!;
  return renderToStaticMarkup(
    createElement(SurfaceProvider, null, createElement(BrowserProductTheme, { children: createElement(TaskResultReader, {
      sessionId: "root",
      task,
      background: { items: [], tasks: [task], byKey: new Map([[task.key, task]]), calls: [], callsObservedAt: null, callsError: null, refreshCalls: () => {}, unresolvedCalls: new Set(), backgroundActivity: 1 },
      subagentTranscript: { transcript: EMPTY_TRANSCRIPT, loaded: true, observed: false, loadEarlier: () => {} },
      desktop: true,
      onAnswerApproval: () => {},
    }) })),
  );
}

test("native timer result shows summary, prompt, outcome and unavailable controls note", () => {
  const html = renderObserved({ reporting_freshness: "stale", outcome_detail: "Timer finished" });
  assert.match(html, /data-task-observed-summary/);
  assert.match(html, /Scheduled timer/);
  assert.match(html, /Check build/);
  assert.match(html, /Not reporting \(stale\)/);
  assert.equal(html.match(/Timer finished/g)?.length, 1);
  assert.match(html, /native · no live output/);
  assert.doesNotMatch(html, /data-task-detail-stop/);
  assert.match(html, /Quote to Prompt/);
});

test("observed summary reflects kind, freshness and stop capability", () => {
  const html = renderObserved({ task_kind: "daemon", reporting_freshness: "unreported", stop_capability: "supported" });
  assert.match(html, /data-task-observed-summary/);
  assert.match(html, /Background daemon/);
  assert.match(html, /Unreported/);
  assert.match(html, /data-task-detail-stop/);
});

test("native command shows actual summary, full command and no invented output", () => {
  const html = renderObserved({task_kind: "command", command_preview: "export PATH=/bin:$PATH\nset -euo pipefail\ncd /work\nmake test"});
  assert.match(html, /make test/);
  assert.match(html, /export PATH=/);
  assert.match(html, /Task id/);
  assert.doesNotMatch(html, /data-background-output-tail|data-task-detail-stop/);
});
