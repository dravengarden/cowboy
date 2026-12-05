import { test } from "bun:test";
import { assertEquals } from "../../../tools/test-assert.ts";
import { derive } from "../derive";
import type { ContentBlock, Envelope } from "../protocol";
import { stripDelegationReminder, stripLinkedSessionContext } from "../promptOrigin";
import { sentPromptBefore } from "../refusedMessage";
import { createSessionFailureMessage } from "../sessions/createSessionSubmit";
import { createSolDelegationCaption } from "./useCreateSolDelegation";
import {
  createSessionModel,
  createSolDelegationChecked,
  createSolDelegationField,
  formatRemainingPercent,
  modelFamily,
  normalizeSessionSolDelegation,
  type SessionSolDelegation,
  solDelegationEligibleModel,
  solDelegationStatus,
} from "./solDelegationModel";

test("create form: the tri-state field is absent unless chosen in the form", () => {
  const offered = { offered: true, override: undefined, ownerDefault: true };
  // Untouched: the Controller applies the owner default.
  assertEquals(createSolDelegationField(offered), {});
  assertEquals(createSolDelegationChecked(offered), true);
  assertEquals(createSolDelegationField({ ...offered, ownerDefault: false }), {});
  assertEquals(createSolDelegationChecked({ ...offered, ownerDefault: false }), false);
  // A choice made in the form is explicit either way, even when it matches.
  assertEquals(createSolDelegationField({ ...offered, override: false }), { sol_delegation: false });
  assertEquals(createSolDelegationField({ ...offered, override: true }), { sol_delegation: true });
  assertEquals(createSolDelegationChecked({ ...offered, override: false }), false);
  // While the default loads, nothing explicit is sent and the switch is off.
  assertEquals(createSolDelegationField({ ...offered, ownerDefault: undefined }), {});
  assertEquals(createSolDelegationChecked({ ...offered, ownerDefault: undefined }), false);
  // An unreadable default: what the person sees is what the session gets.
  assertEquals(createSolDelegationField({ ...offered, ownerDefault: null }), { sol_delegation: false });
  // Not offered for this agent and model: never sent.
  assertEquals(createSolDelegationField({ offered: false, override: true, ownerDefault: true }), {});
  assertEquals(createSolDelegationCaption(false, true), "Follows your default in Settings → Delegation.");
  assertEquals(createSolDelegationCaption(true, true), "For this session only. Your default stays as it is.");
});

test("create form: offered for Opus, Fable, Neon and Astra models only", () => {
  const cases: [string, string, boolean][] = [
    ["claude-code", "opus[1m]", true],
    ["claude-code", "claude-opus-5-5", true],
    ["claude-code", "claude-fable-5-2[1m]", true],
    ["claude-code", "sonnet", false],
    ["antigravity", "gemini-4-neon", true],
    ["antigravity", "gemini-4-neon-orchestrator", false],
    ["antigravity", "claude-opus-5-5", false],
    ["antigravity", "gemini-4-hydrogen", false],
    ["codex", "gpt-6.2-astra", true],
    ["codex", "gpt-6.2-sol", false],
    ["codex-deepseek", "gpt-6.2-astra", false],
  ];
  for (const [provider, model, eligible] of cases) {
    assertEquals(solDelegationEligibleModel(provider, model), eligible, `${provider} ${model}`);
  }
  assertEquals(solDelegationEligibleModel("claude-code", null), false);
  assertEquals(modelFamily("gemini-4-neon-orchestrator"), null);
  const presets = [{ id: "opus-high", values: { model: "opus[1m]", effort: "high" } }];
  assertEquals(createSessionModel("claude-code", "claude-code/opus-high", presets), "opus[1m]");
  assertEquals(createSessionModel("claude-code", "opus-high", presets), "opus[1m]");
  // "Agent default" resolves from Provider preferences the Web does not see.
  assertEquals(createSessionModel("claude-code", "", presets), null);
  assertEquals(createSessionModel("claude-code", "claude-code/missing", presets), null);
});

test("create form: a network failure says why in place", () => {
  assertEquals(createSessionFailureMessage(new Error("boom")), "boom");
  assertEquals(createSessionFailureMessage("x"), "Session creation failed");
  assertEquals(createSessionFailureMessage(new TypeError("Failed to fetch")).startsWith("Needs a connection."), true);
});

const view = (patch: Partial<SessionSolDelegation> & { gate?: Partial<SessionSolDelegation["gate"]> } = {}) => {
  const base = normalizeSessionSolDelegation({
    enabled: true,
    eligible: true,
    effective: true,
    revision: 3,
    gate: { available: null, reason: "unknown", active: 0, max: 3 },
  })!;
  return { ...base, ...patch, gate: { ...base.gate, ...patch.gate } };
};

test("session settings: the D9 gate states, and the state before the gate is observed", () => {
  const now = Date.UTC(2026, 11, 5, 12, 0);
  const at = (): string => "14:05";
  assertEquals(
    solDelegationStatus(view({ enabled: false, effective: false }), now, at).text,
    "Off: this session does the work itself unless you ask it to delegate.",
  );
  const unknown = solDelegationStatus(view(), now, at);
  assertEquals(unknown.tone, "neutral");
  assertEquals(
    unknown.text,
    "On: suitable tasks go to Codex Sol executors. Codex quota is checked when this session delegates.",
  );
  assertEquals(solDelegationStatus(view({ gate: { available: true, active: 1 } }), now, at), {
    tone: "ok",
    text: "Available · 1 of 3 executors running",
  });
  // The Controller's gate view: account snapshot with the executor overlay.
  assertEquals(
    solDelegationStatus(view({ gate: { available: true, reason: "available", remaining_percent: 62, active: 0 } }), now, at).text,
    "Available · 62% Codex quota left · 0 of 3 executors running",
  );
  assertEquals(
    solDelegationStatus(view({ gate: { available: false, reason: "codex_quota_unavailable", remaining_percent: 40 } }), now, at).text,
    "Codex quota restricted (40% left): tasks stay in this session until it recovers.",
  );
  assertEquals(
    solDelegationStatus(view({ gate: { available: false, reason: "codex_quota_unavailable", remaining_percent: null } }), now, at).text,
    "Codex quota unavailable: tasks stay in this session until it recovers.",
  );
  assertEquals(
    solDelegationStatus(view({ gate: { available: false, reason: "codex_quota_unavailable", remaining_percent: 0.8 } }), now, at),
    { tone: "warning", text: "Codex quota low (0.8% left): tasks stay in this session until it recovers." },
  );
  assertEquals(
    solDelegationStatus(view({ effective: false, gate: { available: false, paused_until_ms: now + 3_600_000 } }), now, at),
    { tone: "warning", text: "Paused after safety refusals until 14:05. Tasks stay in this session meanwhile." },
  );
  // A pause that already ended no longer shows.
  assertEquals(solDelegationStatus(view({ gate: { available: true, paused_until_ms: now - 1 } }), now, at).tone, "ok");
  assertEquals(
    solDelegationStatus(view({ gate: { available: false, reason: "sol_executors_busy", active: 3 } }), now, at),
    { tone: "warning", text: "All 3 executors busy: new tasks stay in this session until one finishes." },
  );
  assertEquals(formatRemainingPercent(12), "12%");
  assertEquals(formatRemainingPercent(-3), "0%");
});

test("session settings: responses normalize; unknown shapes show nothing", () => {
  assertEquals(normalizeSessionSolDelegation({ enabled: true }), null);
  assertEquals(normalizeSessionSolDelegation(null), null);
  // Gate values may be null or absent until the gate lands.
  assertEquals(
    normalizeSessionSolDelegation({ enabled: false, eligible: true, effective: false, revision: 0 })?.gate,
    { available: null, reason: null, remaining_percent: null, paused_until_ms: null, active: null, max: null },
  );
});

const GUIDANCE =
  "<system-reminder>\nCowboy delegation: Sol delegation is on for this session. Hand suitable tasks to Codex Sol executors.\nDelegate: implementation, bug fixes.\nKeep: visual UI/UX design.\n</system-reminder>";
const OFF =
  "<system-reminder>\nCowboy delegation: Sol delegation is off for this session; do the work yourself unless the owner asks to delegate.\n</system-reminder>";

test("user bubbles hide the trailing delegation reminder", () => {
  assertEquals(stripDelegationReminder(GUIDANCE), "");
  assertEquals(stripDelegationReminder(OFF), "");
  assertEquals(stripDelegationReminder(`my prompt\n\n${OFF}`), "my prompt");
  // Only a trailing block: one the person quotes mid-message stays.
  assertEquals(stripDelegationReminder(`${OFF}\nthen more`), `${OFF}\nthen more`);
  assertEquals(stripDelegationReminder("Cowboy delegation: plain text"), "Cowboy delegation: plain text");
  assertEquals(
    stripLinkedSessionContext(`<system-reminder>\nLinked Cowboy sessions: a\n</system-reminder>\n\nhi\n${OFF}`, "c"),
    "hi",
  );
  const chunk = (seq: number, content: ContentBlock, cmid?: string): Envelope => ({
    session_id: "s",
    seq,
    ...(cmid ? { cmid } : {}),
    kind: "update",
    update: { sessionUpdate: "user_message_chunk", content, promptOrigin: { actor: "human", source: "composer" } },
  });
  const timeline: Envelope[] = [
    chunk(1, { type: "text", text: "Plan the migration" }, "c1"),
    chunk(2, { type: "text", text: GUIDANCE }),
    { session_id: "s", seq: 3, kind: "update", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ok" } } },
    chunk(4, { type: "image", mimeType: "image/png", data: "aW1n" }, "c2"),
    chunk(5, { type: "text", text: OFF }),
  ];
  const users = derive(timeline).flatMap((item) =>
    item.kind === "message" && item.role === "user" ? [item.chunks.map((part) => part.type === "text" ? part.text : part.type)] : []
  );
  assertEquals(users, [["Plan the migration"], ["image"]]);
  // Putting a refused prompt back restores what the person wrote, not the reminder.
  assertEquals(
    sentPromptBefore([chunk(1, { type: "text", text: "retry me" }, "c3"), chunk(2, { type: "text", text: GUIDANCE })]),
    { blocks: [{ type: "text", text: "retry me" }] },
  );
});
