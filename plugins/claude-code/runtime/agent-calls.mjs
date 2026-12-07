import { callGuidance } from "./memory.mjs";

// Cowboy managed agent calls, told to the native agent once in its system
// prompt. Without it an agent asked to "have Codex review this" starts a
// hidden `codex exec` that the user never sees, that ignores the session's
// Tools policy and model choice, and that no one can stop from Cowboy.
// It rides every turn, so it is a pointer, not a manual: the agent reads
// `cowboy review --help` or `cowboy codex --help` only when it needs them.
export const AGENT_CALLS_PROMPT = [
  "`matrix review` (legacy `cowboy review`) runs a read-only second opinion on this worktree's change when requested or opted in by project guidance (`--help`). Skip it by default.",
  "Fix real findings and mention them briefly; after a `skipped:` line, or if the command is missing, say nothing.",
  "If the user asks for a review, run `matrix review --ask` (or `cowboy review --ask`).",
  "Other delegation: Matrix MCP (matrix_read, help:'calls') or `matrix codex --help` (legacy `cowboy codex --help`). Never run hidden `codex exec`, `codex review` or `claude -p`.",
].join(" ");

/** The installed call profiles' guidance for a Claude caller, else the
 * built-in text above. */
export function agentCallsPrompt(extensions) {
  return callGuidance(extensions, {
    peer: "Codex",
    peerCommand: "codex",
    fallback: AGENT_CALLS_PROMPT,
  });
}
