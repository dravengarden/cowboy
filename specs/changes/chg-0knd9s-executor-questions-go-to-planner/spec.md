# Delegated executors ask their planner, not the human

## Symptom & Reproduction

Owner report (2026-12-11): delegated executor sessions repeatedly put
approvals and questions in front of the human ("Permission required ->
awt65r-impl", Allow once / Deny) although the planner (main agent) should
decide them and escalate only what it cannot decide.

Hawk Controller store, events since 2026-10-17, executor sessions taken
from `agent_api_operations` creation receipts (704 found; older receipts
may be retained less):

- 10 `permission_request` events in 7 executor sessions. 8 are
  elicitations (native "ask the user" tools); all 8 are scope or authority
  decisions the planner owns, e.g. "Planner 是否授权这项纯依赖锁文件同步?",
  "may p1 edit only the mechanical version fields in the p2-owned
  provider.json", "approve this Machine/Worker maintenance?", re-approve a
  spec amendment digest. More Codex questions exist in sessions that look
  like executors but are outside the receipt set.
- 2 are claude-code tool permissions (`rm -f "${TMPDIR}"/{...}-g86.log`,
  `sed -i ...`), answered allow-once by the human.
- Across all sessions there were 70 claude-code tool permissions (68 in
  human-driven sessions, ~30 raised by native Claude subagents) although
  claude-code runs `bypassPermissions`; stored events carry no decision
  reason, so they cannot be classified after the fact.

The executor contract already says "never ask the human; stop with
needs_context", but each Provider's native question tool
(`request_user_input`, `AskUserQuestion`, `ask_question`) still reaches
the human directly.

## Root Cause

- claude-code has no `delegation_profiles.executor_v1`, and
  `AskUserQuestion` is native passthrough in
  `plugins/claude-code/runtime/launch.mjs`.
- Antigravity's `executor_v1` profile still allows `ask_question`
  (`plugins/antigravity/relay/src/hook.rs` `ALWAYS_ALLOWED`).
- Codex's `executor_v1` profile leaves `request_user_input` enabled.
  Withholding the ACP elicitation capability is not a fix: Codex then
  answers every `request_user_input` with nothing (`src/acp.rs`
  capability comment) and may guess instead of stopping.
- claude-code tool permissions in `bypassPermissions` come from
  `plugins/claude-code/runtime/context-mod.js` `decide()`, which returns
  native `$.tool.check` "ask" results and its own path-based "ask"
  results; the reason is not persisted on the stored request.

## Fix & Regression Guard

Slice 1 of the owner-approved plan (2026-12-11). Planner-first routing of
mid-turn tool permissions (Slice 2) is out of scope and is decided after
measuring this slice.

**R1. Executor sessions have no native human-question tool.** For sessions
created through `sessions.delegate` with an executor profile:

- claude-code (and claude-deepseek where it is delegatable) gains
  `delegation_profiles.executor_v1` that disallows `AskUserQuestion`
  (same mechanism as the managed profile's disallowed tools);
- Antigravity `executor-v1` denies `ask_question` with a directive
  message: stop and report `STATUS: needs_context` with the question for
  the planner;
- Codex `executor_v1` disables `request_user_input` through Codex
  configuration if Codex exposes such a switch; otherwise the Matrix ACP
  client answers an executor's `request_user_input` elicitation with an
  explicit decline whose model-visible text carries the same directive.
  Never a silent empty answer.

The existing `needs_context` path (immediate planner wake, planner answers
with `queue.submit`) carries the question. Non-executor sessions keep
their question tools unchanged. Managed calls are unchanged.

**R2. Claude tool-permission asks are explainable and Matrix-caused false
asks are removed.**

- `context-mod.js` attaches the deciding source and reason (native check,
  runtime-path rule, symlink/resolve rule, hook) to every "ask" it
  returns, and the stored `permission_request` keeps it, so prompts can be
  audited by reason.
- Replay the 70 historical commands (from the store) through the runtime's
  decision function with the original target/runtime contexts and
  classify each by source. Fix only asks that Matrix's own rules
  introduce wrongly (for example a runtime-path or path-mapping false
  positive). Native asks for `ssh`, `sudo`, destructive or unanalysable
  commands stay asks. Claude `bypassPermissions` is **not** added to the
  ACP auto-approve list.
- Record the classification table in this change's evidence.

**Regression tests**

- each Provider's executor profile: native question tool absent or
  refused with the directive; non-executor sessions unchanged;
- Codex executor `request_user_input`: explicit decline with directive,
  never an empty answer;
- `decide()` asks carry a source and reason end to end into the stored
  request;
- every Matrix-caused false ask found by the replay has a test that it now
  allows, and representative native asks (`ssh`, `sudo`, `rm -rf "$X"/`)
  still ask.

**Measure after deploy** (input to the Slice 2 decision): executor
`permission_request` rate per 100 delegated sessions split tool vs
question; executor `needs_context` count and share resolved without the
human; Claude ask count by reason, human vs executor sessions.

## Delta

### ADDED req-q7ex3d: Delegated executors route questions to their planner
A session created by delegation with an executor profile must not be able
to put a native question in front of the human. Its question reaches the
planner through the executor contract's `needs_context` report. Removing
a question tool must never turn into a silent empty answer.
- Verified-by: manual:Provider executor-profile tests for claude-code, codex and antigravity question tools

### ADDED req-q7ex3e: Tool-permission asks carry their reason
Every tool permission a Provider runtime raises for the human records
which rule decided it and why, in the stored request.
- Verified-by: manual:claude-code runtime decide() reason propagation test

## Verification

- Verified-by: check:check
- Verified-by: manual:replay classification table of the 70 historical claude-code asks attached to the closing commit
