# Prefer Sol delegation for Opus, Fable, Neon and Astra sessions

Status: design, revision 3 (2026-12-05). Not implemented.

Revision 3 applies the owner's answers: Fable and Astra parents are eligible;
the quota gate admits while more than 1% remains (configurable); explicit
owner requests bypass it; executor approvals surface in the parent (D11).

## 0. Review record (revision 1 → 2)

Design review: Antigravity Gemini Neon High, call
`call-fcd8a68b9ebd3fe843596543`, verdict `needs-attention`.

| # | Severity | Finding | Resolution |
|---|---|---|---|
| R1 | critical | `session_capabilities` `Override` is `deny_unknown_fields`; a new field breaks rollback and wipes other overrides | D1: own key `session_sol_delegation:<id>` |
| R2 | high | `claim_carrier` is single-shot; no restart-safe stripping, wrong ordering versus dispatch provenance, no model-switch delta, forks | D4: dedicated delivery state, claimed after provenance, deltas derived from state |
| R3 | high | Quota fields, window identities, `needs_read` and synchronous status were wrong | D7: `usage::read_one` on the resolved account, windows by `windowDurationMins`, cache-only status |
| R4 | high | Gate contradicted Q3; `codex-deepseek`; replay ordering | D7: Provider `codex` only, owner-request bypass, gate after receipt replay |
| R5 | high | Model matching, default presets at creation, orchestrator Neon, agent-created children | D2/D3: resolved model + `selection::family`, owner root creations only |
| R6 | high | Cyber pause windows, durability, enforcement, truncation, wording | D6: durable rolling rule enforced at admission; refusal detection before truncation |
| R7 | medium | "Active" executor undefined; race | D8: open watches + atomic reservation |
| R8 | medium | Create wire field, agent write boundary, help topic, token attribution | D3/D4/D9/D10 |

## 1. Problem and goal

The owner plans with Claude Opus or Fable, Gemini Neon or Codex Astra and wants suitable work
executed by Codex Sol, which is cheaper and good at well-specified
implementation. Today this only happens when the owner asks for it
(`prepare-delegation` / `dispatch-plan`), so an Opus or Neon session usually
does every task itself.

Goal: an opt-in setting. When it is on, an Opus, Fable, Neon or Astra session prefers to
hand suitable tasks to a Codex Sol executor (`sessions.delegate`) and chooses
the Sol reasoning effort per task. When it is off, behavior is exactly as
today.

Hard standard (owner): a Cowboy feature must not affect the agent by default,
must not waste tokens, and must not cause avoidable prompt-cache misses.

### Non-goals

- Changing reviews or managed calls.
- Delegation policy for weaker models (Sonnet, Hydrogen, Sol itself, Luna,
  DeepSeek and others).
- The Controller deciding to delegate. The parent agent decides; the
  Controller supplies the rules, enforces the gates and reports state.
- Spending Codex reset credits or extra usage.

## 2. Evidence

- `prepare-delegation` already defaults executors to Codex
  (`sol-6-2-medium`; `sol-6-2-max` for large or subtle work; no Astra or Fable
  unless asked; visual UI/UX design never goes to GPT models).
- Codex usage is collected per account (`provider_accounts::usage::read_one`,
  `refresh_one`). Windows are identified by `windowDurationMins` (observed:
  `codex` bucket, 10080-minute window); model-specific buckets carry a
  `limitName`. Raw fields such as `ordinaryUsageAllowed`,
  `rateLimitReachedType` and `spendControlReached` appear in observed payloads
  but are not normalized by the collector.
- OpenAI's cyber safety filter ends turns with a fixed "flagged for possible
  cybersecurity risk" text; managed calls classify it through
  `managed_calls/runner/outcome.rs::provider_refusal` as `refusal` /
  `cyber_flag` (31 historical calls). Peer completion notices
  (`peer_notices.rs`) only report `finished` with a 1,200-character tail.
- Per-session preference keys with their own endpoint exist for context
  renewal (`session_context_rollover:<id>`) and delivery policy
  (`session_delivery_policy:<id>`).
- `selection::family(model)` maps `opus[1m]` / `claude-opus-*` to `opus` and
  `gemini-*-neon` to `gemini-neon`.

## 3. Decisions

### D1. Storage

- Session key `session_sol_delegation:<id>`:
  `{"schema":1,"revision":N,"enabled":bool}` with compare-and-set on
  `revision`, added to the session-state prefixes so it follows session
  persistence, Trash and deletion. Absent = off.
- Owner default: preferences scope `delegation`,
  `{"prefer_sol_for_new_sessions": bool}`, default `false`.
- Effective value = `enabled && eligible(session)` (D2) and not paused (D6).
- Writes: the owner through `GET|PUT /api/sessions/{id}/sol-delegation` and
  Settings. Through the Agent API an agent may turn its own session off but
  never on (`tools_widening_denied`), and it may not write the `delegation`
  preference scope or the Service keys in D7/D8.

Reason: an independent key is rollback-safe (older Controllers ignore it) and
does not interact with `session_capabilities` decoding or inheritance.

### D2. Eligibility

A session is eligible when all hold:

- Its resolved model is: `observed_configuration.model`, else
  `config_preferences.model`, else the pinned package's
  `default_preferences.model`.
- Provider `claude-code` and `selection::family(model)` is `opus` or
  `fable`; Provider `antigravity` and `family == "gemini-neon"` and the model
  is not the orchestrator variant (`is_orchestrator_model`); or Provider
  `codex` and `family == "astra"`. Opus served through Antigravity is not
  eligible.
- Ordinary session: not system, closing, trashed, a managed child, an
  orchestrated child, a `sessions.delegate` executor, or created by an agent
  through `sessions.create`.

The toggle is shown only for eligible sessions. A model change away from an
eligible model makes the effective value false and keeps the stored field.

### D3. The owner default applies to new owner-created sessions only

- Creation requests (`NewSessionRequest`, `execution::sessions::CreateRequest`)
  gain `sol_delegation: Option<bool>`: `None` uses the owner default,
  `Some(x)` sets it for this session.
- The Controller writes `session_sol_delegation:<id>` before the first
  prompt only for owner (non-agent) root creations whose resolved model is
  eligible. Agent-created sessions and executors get nothing.
- Changing the owner default never touches existing sessions.
- Native forks (`sessions.fork`), continuations (`sessions.context_send`)
  and duplicates (`sessions.duplicate` with `inherit_settings`) pass the
  source's stored value explicitly as `sol_delegation: Some(x)` (absent
  source = `Some(false)`), so the owner default never overrides a source
  that is off. A duplicate without `inherit_settings` is a new owner
  creation and uses the owner default.
- Only native forks copy the delivery state (D4), with `claimed` cleared,
  because they keep the source's native history. Continuations and
  duplicates start a fresh context and get no delivery state, so their
  first prompt carries the guidance.
- The create form shows the toggle preselected from the owner default.

### D4. Delivery to the model without cache misses

Key `session_sol_delegation_delivery:<id>`:
`{"delivered": null|true|false, "epoch": N, "claimed": null|{cmid, target, text}}`.

- After `record_dispatch_provenance` fixes the prompt's `cmid`, the
  dispatcher compares `effective` with `delivered`:
  - `delivered == null` and effective off: nothing (zero tokens).
  - effective on and `delivered != true`: attach the guidance block (≤ 300
    tokens, self-contained, pointing only to
    `control.describe('sessions.delegate')`).
  - effective off and `delivered == true`: attach a one-line off notice.
  - otherwise nothing.
- The text is claimed with CAS as `claimed {cmid, target, text}` before
  sending and appended as a separate trailing text block
  `<system-reminder>\nCowboy delegation: …</system-reminder>` (works for
  image-only prompts; the Web hides it like the linked-context reminder).
  Delivery is confirmed like the context-renewal preamble: once agent output
  (message, thought or tool call) follows the carrying prompt, `delivered`
  becomes `target` and `claimed` is cleared.
- A requeue (including `finish_deferred_dispatch`) or a Controller restart
  strips exactly the trailing block equal to `claimed.text` (persisted, not
  in-memory); a retry with the same `cmid` re-attaches the same text, so the
  block is never doubled or lost.
- Skipped for slash commands, compaction prompts and steering (`Steer`
  bypasses prompt content); the next ordinary prompt carries it.
- Clear and context renewal bump `epoch` and reset `delivered` to `null`; the
  renewal text itself stays static. The next prompt re-attaches the block if
  the setting is on.
- Model switches need no special case: eligibility changes `effective`, and
  the comparison emits the on or off text.
- The text is never in the system prompt or MCP instructions, and toggling
  never restarts the worker. New text sits after the cached prefix, so a
  toggle costs only its own tokens.
- `cowboy_status` adds `sol_delegation:{available, reason}` only while
  effective. It is synchronous and reads only an in-memory per-owner gate
  snapshot (last resolved Codex account and its last gate result, updated by
  gate checks and usage updates) and the pause record; with no snapshot yet
  it reports `available: null, reason: "unknown"`.

### D5. Routing rules (guidance only)

The guidance block tells the parent:

Delegate to Sol when the task is implementation, bug fixing with a
reproduction, tests, refactors, migrations, build or gate fixes, mechanical
bulk edits, documentation with a complete spec, or codebase research that
returns findings, and it is large enough to pay for the hand-off (about 15
minutes or more of agent work, or many files to read).

Keep in the parent: visual UI/UX design decisions; anything that needs the
owner (questions, approvals, logins, secrets, payments, devices); work whose
context cannot fit in a brief; integrating results and deciding completion;
security-testing work of the kind Sol's provider screens (state it briefly in
neutral terms; no keyword lists).

Primary aim: the parent plans so that Sol finishes each task in one go. A
brief is decision-complete before dispatch: every foreseeable choice is made,
ownership and verification commands are explicit, the needed context and
pointers are included, and human steps (logins, authorizations, secrets) are
done with the owner before dispatch. A `needs_context` stop or a permission
prompt from an executor is a planning miss the parent should learn from in
later briefs.

Effort: `codex/sol-6-2-medium` by default; `codex/sol-6-2-max` for large
multi-file work or subtle concurrency, data or protocol work, with the reason
in the brief. Briefs follow `prepare-delegation`: decision-complete, one owner
per path, exact verification commands, neutral wording. Deploys and remote
mutations follow the target project's AGENTS.md.

Preset choice is guidance, not a Controller rule: the owner can still ask for
any preset.

### D6. Sol cyber safety

- Completion notices run `provider_refusal` on the untruncated final text
  before taking the tail, in every path: async notices (`peer_notices.rs`),
  inline receipts (`peer_notices/inline.rs`) and restart recovery
  (`peer_notices/recovery.rs`). A match reports `outcome:"refused",
  detail:"cyber_flag"` and tells the parent to take the task back and not
  resend it to Sol.
- Durable per-parent record `session_sol_delegation_refusals:<id>` (timestamps
  of the last refusals). Two `cyber_flag` refusals within a rolling 24 hours
  pause policy delegation for that parent for 24 hours from the second one.
  The second notice says so, and admission (D7) refuses with
  `sol_delegation_paused` until the pause ends.

### D7. Codex quota gate (Controller-enforced cost guard)

Applies to `sessions.delegate` whose target Provider is `codex` (not
`codex-deepseek`) while the parent's setting is effective. It runs inside
`control/apply.rs` after `admit_agent_operation`, so replaying an operation
returns its persisted receipt instead of re-checking live quota.

1. Resolve the target account (the one `delegate.rs` would bind) and read
   `provider_accounts::usage::read_one`.
2. The observation is stale when usage is missing, `refresh.stale` is true,
   or `now_ms - observed_at_ms > refresh_interval_ms`. If stale, run one
   bounded `refresh_one` (5 s timeout, within the existing per-account usage
   rate limits) and read again. If `refresh_one` is rate-limited or not due
   and the observation is still missing or stale by error, refuse.
3. Refuse with `codex_quota_unavailable` and a reason when: there is still no
   observation; any account-level window (bucket without `limitName`,
   identified by `windowDurationMins`; traverse `rateLimitsByLimitId`
   ignoring buckets with a non-empty `limitName`, falling back to
   `rateLimits` when that map is absent; no account-level window at all is a
   refusal) has `100 - usedPercent` at or below
   `delegation.codex_min_remaining_percent` (Service key, default 1, range
   0–100); or a raw
   guard is present and negative (`ordinaryUsageAllowed == false`,
   `rateLimitReachedType` non-null, `spendControlReached == true`, checked
   on the top level and on each account-level bucket). Absent raw fields are
   ignored.
4. Also refuse with `sol_delegation_paused` during a D6 pause.

`sessions.delegate` gains `owner_requested: bool` (default false). When the
owner explicitly asked for this delegation in the current turn, the agent sets
it and the gate is skipped and logged. This is a cost guard, not an access
boundary, so a trusted flag is sufficient. Delegations from sessions with the
setting off are never gated (unchanged behavior).

### D8. Concurrency

Active executors of a parent = its delegated `codex` executors with an open
completion watch, plus creations in flight. A slot is reserved atomically
before creation (like `peer_notices::Slot`) and released on failure or when
the watch settles. At most `delegation.sol_max_active_per_parent` (Service
key, default 3) per parent; beyond that `sol_executors_busy`. Applies to the
same gated path as D7, including owner-requested delegations.

### D9. UX

- Session Settings → Delegation: "Prefer Sol for delegated work" (eligible
  sessions only), with the gate state: available, Codex quota low (with
  percentage), paused after safety refusals (until when), executors busy.
- Settings → Delegation: "New planning sessions prefer Sol", captioned
  "Applies to new Opus, Fable, Neon and Astra sessions. Existing sessions
  keep their own setting."
- Create form: the toggle, preselected from the owner default.

### D10. Observability

Counts only (no prompts or paths): policy delegations by preset; refusals by
reason (`codex_quota_unavailable`, `sol_executors_busy`,
`sol_delegation_paused`, `cyber_flag`); owner-requested bypasses; executor
outcomes and executor tokens per task. Parent-token attribution is out of
scope for the first implementation (follow-up).

## 4. Compatibility and rollback

- New keys are ignored by older Controllers; rolling back leaves them inert.
  Text already delivered stays in history; no new text is produced.
- `session_capabilities` is unchanged.
- Older Web clients do not send `sol_delegation` on create; `None` uses the
  owner default.

### D11. No approvals for delegation; human approvals answered in the parent

Goal: delegating needs no approval, and executors finish without stopping.
Two different kinds of stop are handled differently:

- An executor that needs a decision or information stops with
  `needs_context`; the parent agent handles it (existing executor contract).
  The owner is not involved.
- A human-in-the-loop request (a tool permission prompt the policy requires
  the owner to answer) cannot go to the parent agent; it must reach the
  owner, and the owner must be able to answer it from the parent session.

1. No approval to delegate. Under this policy the parent delegates without
   asking the owner to approve the split or the spawn (the guidance says so;
   `prepare-delegation`'s "dispatch only after approval" applies only when
   the owner asked for a plan first). Logins, authorizations and other human
   steps are still arranged by the parent with the owner before dispatch, as
   today.
2. Fewer permission prompts. Sessions already start in the Provider's
   full-access mode when it is offered (`startup_full_access_mode`, Codex
   Full Access auto-approves in `permission_auto_approve_enabled`), so Sol
   executors normally raise no native tool prompts. No path-scoped rule is
   added. What can still need the owner: a native prompt when full access is
   not in effect, a managed-call approval (`call_approval`), and a question
   (elicitation). All three are covered by 3.
3. Owner answers from the parent. Today the parent only shows
   `DelegationWaitLine` ("… waiting for your approval") with a link, and the
   push notification opens the child. New:
   - The parent's watch list (`GET /api/sessions/{id}/watches`) carries, per
     executor, its pending owner inputs: native permission requests
     (`request_id`, tool title, two-line summary, options), managed-call
     approvals and questions, updated live.
   - The delegated-task line in the parent transcript expands into one row
     per pending input with the same actions as the child's own overlay:
     **Allow once**, **Allow for this task** (when the request offers an
     "always" option), **Deny**, **Open task**; questions show **Answer**
     (opens the child's question sheet in place).
   - A strip above the parent's composer (the `PendingPanel` pattern):
     "N sub-tasks need your input", expandable to the same rows.
   - The parent's row in the Sessions list counts its executors' pending
     inputs in its action badge.
   - The push notification for an executor's input opens the parent with
     that row focused (`/?session=<parent>#input=<child>:<request>`).
   Answers go to the child exactly as from the child's view (WebSocket
   `permission` with the child's session id, `POST
   /api/sessions/{child}/calls/approval`, the child's question answer), so
   no new authority is created; the server checks that the owner can see
   the child. The parent agent is not woken and never answers these.

## 5. Decided by the owner (revision 3)

1. Eligible parents: Claude Opus and Fable, Gemini Neon, Codex Astra. Weaker
   models are not.
2. Quota: delegate while more than 1% remains in every account-level Codex
   window; configurable (`delegation.codex_min_remaining_percent`).
3. Explicit owner requests bypass the quota gate (`owner_requested`).
4. Delegation needs no owner approval; executors' permission prompts are
   shown in the parent and answered there by the owner, without waking the
   parent agent; executor questions that are not human-in-the-loop go to the
   parent agent (D11).
