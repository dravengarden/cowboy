# Prefer Sol delegation for Opus and Neon sessions

Status: design, revision 1 (2026-12-05). Not implemented.

## 1. Problem and goal

The owner plans with Claude Opus or Gemini Neon and wants suitable work
executed by Codex Sol, which is cheaper and good at well-specified
implementation. Today this only happens when the owner asks for it
(`prepare-delegation` / `dispatch-plan`), so an Opus or Neon session usually
does every task itself.

Goal: an opt-in setting. When it is on, an Opus or Neon session prefers to hand
suitable tasks to a Codex Sol executor (`sessions.delegate`) and chooses the
Sol reasoning effort per task. When it is off, behavior is exactly as today.

Hard standard (owner, from the native-first exposure plan): a Cowboy feature
must not affect the agent by default, must not waste tokens, and must not
cause avoidable prompt-cache misses.

### Non-goals

- Changing reviews. Review routing (`calls.capabilities.review_selection`)
  stays as it is.
- Delegation from Codex, Sonnet, Fable, Hydrogen, DeepSeek or other sessions.
- Automatic delegation decided by the Controller. The parent agent decides;
  the Controller only supplies the rules, enforces the gates and reports
  state.
- Spending Codex reset credits or extra usage.

## 2. Evidence

- Executor default is already Codex in the `prepare-delegation` skill
  (`sol-6-2-medium` default, `sol-6-2-max` for large or subtle work, never
  Astra or Fable unless asked; visual UI/UX design never goes to GPT models).
- `calls.capabilities().quota` already reports the Codex account: `status`,
  `stale`, `observed_at_ms`, `limits.ordinaryUsageAllowed`,
  `rateLimitsByLimitId.codex.primary.usedPercent` (weekly window),
  `rateLimitReachedType`, `spendControlReached`, `needs_read`.
- Sol cyber safety: OpenAI's filter ends turns with a fixed "flagged for
  possible cybersecurity risk" text. 31 managed calls were refused this way
  (`docs/design/native-first-capability-exposure-plan.md` E1, D14); managed
  calls record it as `refusal` / `cyber_flag`. Delegated executor sessions have
  no equivalent classification today.
- Per-session capability overrides exist: settings key
  `session_capabilities:<id>` (CAS `revision`, `deny_unknown_fields`, copied
  with `revision: 0` to continuations), computed by
  `components/server-runtime/src/server/capability_exposure.rs`.
- Model-visible context can be attached to the next real prompt without
  touching the system prompt or MCP instructions: the linked-context carrier
  (`session_context::claim_carrier`) and the context-renewal preamble
  (`docs/context-rollover.md`).

## 3. Decisions

### D1. Names and storage

- Session field: `sol_delegation: bool` in the existing
  `session_capabilities:<id>` document (optional; absent = `false`). It is a
  capability override like the others, written through
  `tools.capabilities_set` / `PUT /api/sessions/{id}/capabilities`.
- Owner default: preferences scope `delegation`, field
  `prefer_sol_for_new_sessions: bool`, default `false`.
- Effective value: `sol_delegation && eligible(session)` (D2).

Reason: reuses the rollback-safe per-session document and its CAS writes; the
owner default is a user preference, not a Service selector, because Service
selectors are live and would change existing sessions.

### D2. Eligibility (hard invariant)

A session is eligible only when all hold:

- Provider `claude-code` with model family Opus (preset model `opus`), or
  Provider `antigravity` with model family Gemini Neon (`gemini-neon-*`).
- Ordinary session: not system, closing, trashed, a managed child, an
  orchestrated child or an executor created by `sessions.delegate`. Executors
  therefore never delegate further.

The UI shows the toggle only for eligible sessions. If the session's model
changes away from Opus or Neon, the effective value becomes `false` and the
stored field is kept, so switching back restores it.

### D3. The global default applies to new sessions only

When a session is created (Web, CLI, `sessions.create`), the Controller reads
`prefer_sol_for_new_sessions` once. If it is true and the new session is
eligible, the Controller writes `sol_delegation: true` into the new session's
document before its first prompt. Later changes to the owner default never
touch existing sessions. Continuations and duplicates copy the source
document, as they already do. Sessions that existed before this feature have
no field and stay off.

The create form shows the toggle preselected with the owner default, so the
owner can change it for this session.

### D4. Delivery to the model without cache misses

- Off: nothing is added anywhere. No status field, no help text, no tool or
  instruction change. This satisfies the hard standard.
- On: a compact guidance block (target ≤ 300 tokens; the rules in D5 in short
  form plus a pointer to `cowboy_read({help:'delegation'})` for details) is
  attached as a Cowboy context carrier to the next real prompt. It becomes
  part of the conversation, never of the system prompt or MCP instructions.
- Toggling mid-session attaches a one-line delta carrier to the next prompt
  ("Sol delegation is now on/off"; when on, the full block). The new text sits
  after the cached prefix, so the toggle costs only the new tokens. The worker
  is not restarted and MCP instructions are not changed.
- Clear and context renewal re-attach the block while the setting is on (the
  renewal preamble includes it).
- `cowboy_status` gains `sol_delegation: {available, reason}` only while the
  effective value is true; silent otherwise.

Delivery is idempotent: a carrier is claimed durably like linked context, so
a requeue or retry never delivers it twice and never drops it.

### D5. Routing rules (guidance plus Controller checks)

Delegate to Sol when the task:

- is implementation, bug fixing with a reproduction, tests, refactors,
  migrations, build or gate fixes, mechanical bulk edits, or documentation
  with a complete spec;
- or is codebase research that returns findings;
- and is large enough to pay for the hand-off: roughly 15 minutes or more of
  agent work, or reading many files. Smaller work stays in the parent.

Keep in the parent:

- visual UI/UX design decisions (look, layout, interaction, mockups); owner
  rule: no GPT models for this;
- anything that needs the owner: questions, approvals, logins, secrets,
  payments, physical devices;
- work whose context cannot fit in a brief (it depends on a long
  conversation with the owner);
- integration of the executors' results and the decision whether the work is
  done;
- tasks likely to trip Sol's cyber safety filter (D6).

Sol reasoning effort, chosen by the parent per task:

- `codex/sol-6-2-medium` by default;
- `codex/sol-6-2-max` for large multi-file work or subtle concurrency, data
  or protocol work where medium is likely to fail; the parent states why in
  the brief;
- never Astra, Luna or Fable through this policy.

Briefs follow `prepare-delegation`: decision-complete, orthogonal ownership,
exact verification commands, neutral engineering wording. Deploy and remote
mutations follow the target project's AGENTS.md; the parent verifies the
receipts.

### D6. Sol cyber safety

- Do not delegate tasks whose substance is offensive security: exploits or
  proofs of concept, malware or payload analysis, credential extraction,
  bypassing authentication, authorization or sandboxing, penetration testing
  or vulnerability hunting. Defensive work described in neutral engineering
  terms (access settings, validation, durability) may go to Sol.
- The Controller classifies a delegated executor's turn whose final text is
  the cyber-flag message as `refused` with detail `cyber_flag` in the
  completion notice. The parent takes the task back and does not resend the
  same task to Sol.
- Two `cyber_flag` refusals in one parent within 24 h set
  `sol_delegation.available=false, reason:"cyber_flag"` for that parent for
  the rest of the day. The guidance tells it to do the work itself.

### D7. Codex quota gate (Controller-enforced)

For a parent with effective `sol_delegation`, `sessions.delegate` and
`sessions.create` with a Codex target check the Codex quota account first:

- Refresh the observation when it is stale or `needs_read` (bounded by the
  existing usage-request rate limits; never a burst).
- Admit only if `status == "available"`, `ordinaryUsageAllowed`, no
  `rateLimitReachedType`, no `spendControlReached`, and the primary (and the
  secondary, if present) `usedPercent` is below the Service key
  `delegation.codex_max_used_percent` (default 85).
- Otherwise refuse with `codex_quota_unavailable` and the reason. The parent
  does the work itself. When the quota is unknown, the gate refuses (fail
  closed: unknown quota must not start a large executor run).
- Reset credits and extra usage are never used by this path.

The same check feeds `cowboy_status.sol_delegation.available`, so the agent
usually sees the state before it tries to delegate.

### D8. Concurrency

At most `delegation.sol_max_active_per_parent` (Service key, default 3) Sol
executors run per parent at once; a further delegation is refused with
`sol_executors_busy`. The parent can wait for a notice or do the work itself.

### D9. UX

- Session Settings → Delegation: "Prefer Sol for delegated work" (eligible
  sessions only), showing whether it is on and the current gate state
  (available, quota low, cyber flag pause).
- Settings → Delegation: "New Opus and Neon sessions prefer Sol", with the
  note "Existing sessions keep their own setting."
- Create form: the toggle, preselected from the owner default.

### D10. Observability

Record counts only (no prompts or paths): delegations made under the policy
(by preset), refusals by reason (`codex_quota_unavailable`,
`sol_executors_busy`, `cyber_flag`), executor outcomes, and parent and
executor tokens per delegated task. These numbers decide later default
changes.

## 4. Compatibility and rollback

- `session_capabilities` documents with `sol_delegation` are only read by new
  Controllers. An older Controller does not read the key and treats the
  session as off.
- Rolling back leaves stored fields inert. The carrier text already delivered
  stays in history; no new carriers are produced.

## 5. Open questions for the owner

1. Opus only, or also Fable sessions? This design follows "only Opus and
   Neon" and excludes Fable and Sonnet.
2. Quota threshold: 85% of the weekly Codex window by default?
3. Should the parent also apply the quota gate to Codex delegations the owner
   asks for explicitly? Current answer: no; the gate only applies to
   policy-driven delegation, and explicit owner requests keep today's
   behavior.
