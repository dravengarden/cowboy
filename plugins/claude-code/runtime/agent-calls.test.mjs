import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { AGENT_CALLS_PROMPT, agentCallsPrompt } from "./agent-calls.mjs";

test("the agent-calls prompt routes reviews through Cowboy", () => {
  assert.match(AGENT_CALLS_PROMPT, /`matrix review`/);
  assert.match(AGENT_CALLS_PROMPT, /`cowboy review`/);
  assert.match(AGENT_CALLS_PROMPT, /Never run hidden `codex exec`, `codex review` or `claude -p`/);
  // A Claude agent never calls its own family.
  assert.doesNotMatch(AGENT_CALLS_PROMPT, /cowboy claude/);
  // A pointer, not a manual: it rides every turn's system prompt.
  assert.ok(AGENT_CALLS_PROMPT.length < 900, AGENT_CALLS_PROMPT.length);
  // Reviews are opt-in, and skipping is the default.
  assert.match(AGENT_CALLS_PROMPT, /Skip it by default/);
  assert.match(
    AGENT_CALLS_PROMPT,
    /read-only second opinion.*when requested or opted in by project guidance/,
  );
  assert.doesNotMatch(AGENT_CALLS_PROMPT, /at most once per task|missed bug/);
  assert.match(AGENT_CALLS_PROMPT, /`skipped:` line, or if the command is missing, say nothing/);
  assert.match(AGENT_CALLS_PROMPT, /say nothing/);
  assert.match(AGENT_CALLS_PROMPT, /cowboy review --ask/);
  // No capability dump or JSON template on every turn.
  assert.doesNotMatch(AGENT_CALLS_PROMPT, /capabilities|"schema"/);
});

test("the installed Review Plugin owns guidance while legacy sessions retain their fallback", () => {
  const { guidance } = JSON.parse(
    readFileSync(new URL("../../review/contract.json", import.meta.url), "utf8"),
  );
  const prompt = agentCallsPrompt({
    schema: 1,
    calls: { profiles: [{ guidance }] },
  });
  assert.equal(
    prompt,
    guidance.replaceAll("{{peer_command}}", "codex").replaceAll("{{peer}}", "Codex"),
  );
  // One resident pointer line; the review policy is read on demand from
  // calls.capabilities().review_selection.
  assert.match(prompt, /Cross-provider asks, reviews and delegation/);
  assert.match(
    prompt,
    /Matrix MCP \(matrix_read, help:'calls'\); CLI fallback `matrix codex --help`/,
  );
  assert.match(prompt, /`cowboy codex --help`/);
  assert.match(prompt, /Never run hidden `codex exec`, `codex review` or `claude -p`/);
  assert.doesNotMatch(prompt, /review_selection|risk:'high'|opus-max|sol-6-2-max/);
  assert.ok(prompt.length < 240, prompt.length);
  assert.equal(agentCallsPrompt(null), AGENT_CALLS_PROMPT);
  assert.equal(agentCallsPrompt({ schema: 1, calls: null }), AGENT_CALLS_PROMPT);
});
