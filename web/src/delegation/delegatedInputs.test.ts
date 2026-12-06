import { test } from "bun:test";
import { assertEquals } from "../../../tools/test-assert.ts";
import type { PeerWatch } from "../api/peerWatchesApi";
import { peerWatchInputFixtures } from "../protocol.fixtures.generated";
import type { PeerWatchInput } from "../protocol";
import { sessionAttentionLabel } from "../sessionAttentionModel";
import {
  delegatedCallApproval,
  delegatedCallChoices,
  delegatedInputDetail,
  delegatedInputKindLabel,
  delegatedInputs,
  delegatedInputsHeadline,
  delegatedPermissionChoices,
  matchesInputTarget,
} from "./delegatedInputsModel";

const watch = (target: string, inputs: PeerWatchInput[], extra: Partial<PeerWatch> = {}): PeerWatch => ({
  sender: "planner",
  target,
  prompt: `${target}-prompt`,
  kind: "create",
  task_id: null,
  started_at_ms: 0,
  state: "running",
  attention: inputs.length ? "approval" : null,
  last_reminder: null,
  preset: null,
  inputs,
  ...extra,
});

const permission = (child: string, request: string, options = peerWatchInputFixtures.permission.options) => ({
  ...peerWatchInputFixtures.permission,
  child,
  request_id: request,
  options,
}) as PeerWatchInput;

test("rows flatten every executor's inputs once, in watch order, named by task", () => {
  const rows = delegatedInputs(
    [
      watch("child-a", [permission("child-a", "p1"), permission("child-a", "p2")], { task_id: "t3" }),
      // A queued follow-up to the same executor repeats its inputs.
      watch("child-a", [permission("child-a", "p1"), permission("child-a", "p2")], {
        task_id: "t3",
        prompt: "follow-up",
      }),
      watch("child-b", [{ ...peerWatchInputFixtures.question, child: "child-b" } as PeerWatchInput]),
      watch("child-c", []),
    ],
    new Map([["child-b", "Fix the gate"]]),
  );
  assertEquals(rows.map((row) => [row.key, row.task, row.input.kind]), [
    ["child-a:p1", "t3", "permission"],
    ["child-a:p2", "t3", "permission"],
    ["child-b:question-1", "Fix the gate", "question"],
  ]);
  assertEquals(delegatedInputsHeadline(rows), "2 sub-tasks need your input");
  assertEquals(delegatedInputsHeadline(rows.slice(0, 2)), "1 sub-task needs your input");
  // Without a task id or title, the executor id still names the row.
  assertEquals(delegatedInputs([watch("child-z", [permission("child-z", "p")])])[0]?.task, "child-z");
  // Older Controllers send no inputs.
  const legacy = watch("old", []);
  delete legacy.inputs;
  assertEquals(delegatedInputs([legacy]), []);
});

test("an executor's call prompt is one row, at its newest revision", () => {
  const call = (revision: number, ids: string[]): PeerWatchInput => ({
    ...peerWatchInputFixtures.call_approval,
    child: "child-a",
    request_id: ids[0]!,
    request_ids: ids,
    prompt_revision: revision,
  }) as PeerWatchInput;
  const rows = delegatedInputs([
    watch("child-a", [call(1, ["apr-1"])]),
    watch("child-a", [call(2, ["apr-2", "apr-1"])], { prompt: "follow-up" }),
  ]);
  assertEquals(rows.length, 1);
  const input = rows[0]!.input;
  assertEquals(input.kind === "call_approval" && input.prompt_revision, 2);
  // A notification naming any presented request focuses the same row.
  assertEquals(matchesInputTarget(rows[0]!, { child: "child-a", request: "apr-1" }), true);
  assertEquals(matchesInputTarget(rows[0]!, { child: "child-b", request: "apr-1" }), false);
  assertEquals(matchesInputTarget(rows[0]!, { child: "child-a", request: "apr-9" }), false);
});

test("permission rows name what each option does; always only when offered", () => {
  const options = [
    { id: "yes", label: "Yes", kind: "allow_once" },
    { id: "always", label: "Yes, and don't ask again", kind: "allow_always" },
    { id: "no", label: "No", kind: "reject_once" },
  ];
  assertEquals(delegatedPermissionChoices(options), [
    { id: "yes", label: "Allow once", reject: false },
    { id: "always", label: "Allow for this task", reject: false },
    { id: "no", label: "Deny", reject: true },
  ]);
  assertEquals(delegatedPermissionChoices([options[0]!, { id: "never", label: "Never", kind: "reject_always" }]), [
    { id: "yes", label: "Allow once", reject: false },
    { id: "never", label: "Deny", reject: true },
  ]);
  // Unknown kinds keep the agent's own labels, as its overlay does.
  assertEquals(delegatedPermissionChoices([{ id: "x", label: "Proceed", kind: "custom" }]), [
    { id: "x", label: "Proceed", reject: false },
  ]);
  // An evicted request has no options: no invented choice.
  assertEquals(delegatedPermissionChoices([]), []);
});

test("call rows bind the presented requests and keep restricted presets one-shot", () => {
  const input = peerWatchInputFixtures.call_approval as Extract<PeerWatchInput, { kind: "call_approval" }>;
  const approval = delegatedCallApproval(input);
  assertEquals(approval.request_ids, input.request_ids);
  assertEquals(approval.prompt_revision, input.prompt_revision);
  assertEquals(delegatedCallChoices(input).map((choice) => choice.label), [
    "Allow once",
    "Allow for this task",
    "Deny",
  ]);
  const preset = { ...input, reason: "preset_approval_required" as const, request_ids: ["a", "b"] };
  assertEquals(delegatedCallChoices(preset).map((choice) => [choice.id, choice.label]), [
    ["once", "Allow these calls"],
    ["decline", "Deny"],
  ]);
});

test("row text: kind, then the argument line below the title", () => {
  const input = peerWatchInputFixtures.permission as PeerWatchInput;
  assertEquals(delegatedInputKindLabel(input), "Permission required");
  assertEquals(delegatedInputDetail(input), "command: test");
  assertEquals(delegatedInputDetail({ ...input, summary: "Shell" }), null);
  assertEquals(delegatedInputKindLabel(peerWatchInputFixtures.question as PeerWatchInput), "Answer needed");
  assertEquals(delegatedInputKindLabel(peerWatchInputFixtures.call_approval as PeerWatchInput), "Call approval needed");
});

test("the parent's action badge counts its executors' inputs", () => {
  const session = { id: "planner", provider: "claude-code", cwd: "/w", title: "Planner", status: "running" as const };
  assertEquals(sessionAttentionLabel(session, false, 0), null);
  assertEquals(sessionAttentionLabel(session, false, 1), "Sub-task input needed");
  assertEquals(sessionAttentionLabel(session, false, 3), "3 sub-task inputs needed");
  assertEquals(
    sessionAttentionLabel({ ...session, attention: { approvals: 1, questions: 0 } }, false, 2),
    "Approval needed · 2 sub-task inputs",
  );
  assertEquals(sessionAttentionLabel({ ...session, trashed_at_ms: 1 }, false, 2), null);
});

test("folded inputs merge with watches and retain the projected relation", () => {
  const input = permission("child", "p1");
  const rows = delegatedInputs([watch("child", [input])], undefined, [
    { child: "child", task: "Fork title", relation: "forked", input },
    { child: "other", task: "Spawn title", relation: "spawned", input: permission("other", "p2") },
  ]);
  assertEquals(rows.map((entry) => [entry.task, entry.relation]), [
    ["Fork title", "forked"], ["Spawn title", "spawned"],
  ]);
});
