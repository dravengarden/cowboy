# Codex routes new work to GPT-6.3-Astra with effort gates and retires 6.2

## Goal

The owner directs that every new Codex call or spawn runs only
`gpt-6.3-astra`. Default effort is `medium`; `high` is reserved for
genuinely high-risk work; very simple work (cheap analysis, context asks,
economy reviews) may use `low`. Any 6.3 effort above `high` (`xhigh`, `max`,
`ultra`, `persistent`, or any effort Matrix does not know) needs an explicit
human request or approval. No 6.2 model (`gpt-6.2-sol`, `gpt-6.2-astra`) is
used for new work again. Running sessions and existing 6.2 children keep
running undisturbed. Claude, Antigravity and other Providers keep their
routing.

## Context

- Codex Plugin 3.6.x signs `sol-6-2-{medium,high,xhigh,max}`,
  `astra-medium`/`astra-max` (`gpt-6.2-astra`) and `luna-6-max`, and its
  `default_preferences` select `gpt-6.2-sol`/`medium`. The bundled native
  Codex 0.177.3 catalogue lists `gpt-6.3-astra` with efforts `low`, `medium`,
  `high`, `xhigh`, `max`, `ultra`, `persistent` (verified with
  `codex debug models --bundled`; native default effort `low`).
- `models/routing.json` routes every Codex tier to `gpt-6.2-sol` (routine and
  high reviews at `max`; delegation routine/elevated/critical at
  medium/high/max).
- `astra_gate.rs` gates only family `astra` at effort `max`, and is bypassed
  when the owner's GPT reviewer list is exactly `["astra"]`.
- The advisory resolver (`selection/resolve.rs`, used by `models.resolve`
  previews and shadow route receipts) raises the class to `critical` whenever
  a repository risk-profile path rule matches, which selects each Provider's
  critical row; the owner observed far too many maximal-effort runs.
- Live review admission already reaches the `high` tier only through a
  declared `risk:"high"` with a non-empty reason (`risk_reason_required`).
- Public pricing for `gpt-6.3-astra` is $8 input / $40 output per 1M tokens
  (same as `gpt-6.2-astra`, 4x `gpt-6.2-sol`); OpenAI's announcement, as
  reported by third parties, puts Terminal-Bench cost per task at about
  $0.68 (low) to $4.40 (max). The owner judges 6.3 `medium` roughly as strong
  as 6.2 Sol `max`.

## Options & Trade-offs

1. **Reuse preset IDs** (`astra-medium`, `astra-max` → 6.3 values). Stored
   pins would silently move to a new model and price; receipts and ledgers
   would show one ID meaning two models. Presets already resolve per exact
   generation, so reuse buys no continuation safety. Rejected.
2. **New IDs `astra-6-3-<effort>` (chosen).** Same `<family>-<version>-<effort>`
   shape as `sol-6-2-*`. Stale pins to retired IDs fail with a clear
   refusal instead of drifting. Continuations are unaffected because they
   resolve on the child's pinned generation.
3. **Hard-delete 6.2 handling everywhere.** Would break continuation of
   existing 6.2 children and stored owner preferences. Rejected.

For the error code, keep `astra_max_approval_required` (Web, acknowledgement
lists and agents already match it) and broaden its meaning to "Astra effort
above high"; only the messages change.

## Decision & Invariants

### Codex Plugin generation

- Presets: `astra-6-3-low`, `astra-6-3-medium` (`is_default`),
  `astra-6-3-high`, and the restricted `astra-6-3-xhigh`, `astra-6-3-max`,
  `astra-6-3-ultra`, all `model = gpt-6.3-astra`. No `persistent` preset: a
  24-hour mode does not fit managed-call lifetimes; it stays reachable only
  through live session options and is restricted wherever Matrix admits it.
- No `sol-6-2-*`, `astra-medium`, `astra-max` or `luna-6-max` preset.
- `default_preferences` = `gpt-6.3-astra` / `medium`. This also changes the
  default for sessions a human creates (owner-approved). A human may still
  pick any live native option in a session; this change restricts what
  agents and automatic routing start.
- A new Plugin version is released per `docs/agent-driven-plugin-release.md`
  and converged on hawk, ovh and falcon before the Controller release.

### Routing table (Codex rows only)

| Tier | Automatic | Explicitly allowed |
| --- | --- | --- |
| review routine | 6.3 medium | 6.3 low, medium |
| review high | 6.3 high | (any reviewer; restricted efforts gated) |
| review economy | 6.3 low | |
| elevated / critical (advisory) | 6.3 medium / 6.3 high | |
| delegate routine / elevated / critical | 6.3 medium / medium / high | |
| analysis / context ask | 6.3 low | |

No row names a 6.2 model. Cost entries for each 6.3 preset carry
`median_tokens: null` and a note citing the public pricing above, to be
replaced by `model-intel` field data.

### Genuinely high risk

- Live review admission is unchanged: only `risk:"high"` with a concrete
  reason reaches the high tier (6.3 `high`).
- In the advisory resolver, a Codex class of `critical` requires the
  declared risk `high`/`critical` with a category and a non-empty reason. A
  `critical` that comes only from risk-profile path rules (or another
  non-declared source) is capped at `elevated` (6.3 `medium`) for Codex, and
  the resolution records a `codex_class_cap` step with the profile class as
  a hint. The class reported for other Providers, and so Claude's and
  Antigravity's rows, is unchanged.
- Default Skill Config rows for Codex: review routine `astra medium`, high
  and design `astra high`, analysis and quota-conserve `astra low`;
  delegation simple `astra low`, standard and complex `astra medium`.
  Complexity is not risk, so `complex` does not select `high`.

### Restricted efforts

- An effort is restricted when the model family is `astra` and the effort is
  anything other than `low`, `medium`, `high`, or unset/`default`. This
  covers `xhigh`, `max`, `ultra`, `persistent` and unknown future efforts,
  and still covers 6.2 `astra-max` continuations as before.
- Reviews, design reviews and analyses that name a restricted preset (or a
  custom value map with a restricted Astra effort) pass only with an
  explicit human request in the current or previous owner prompt, a short
  owner approval of an assistant question naming it, a Matrix UI
  `Allow once` (via `ask:true`), or an existing approval for the request.
  The human-request classifier recognises `astra` followed (optionally
  after a version such as `6.3` or `6-3`) by `xhigh`, `max`, `ultra` or
  `persistent`, and `6.3` followed by one of them; negation and conditional
  rules keep working. A sentence that only asks about such an effort (a
  question mark, or a price/difference question) is not consent. One
  approval in a turn covers the restricted efforts.
- The owner's GPT reviewer list no longer bypasses the gate (the default
  becomes `["astra"]`, which would otherwise unlock everything).
- Automatic routing and Skill Config priorities never auto-select a
  restricted effort; default `explicit_only` rows list Codex `astra xhigh`
  and `astra max`.
- Agent-chosen Codex configuration — `sessions.create` (including
  `sessions.delegate`), `sessions.duplicate`, `sessions.context_set`
  `next_agent`, and agent `sessions.configure` writes of `model` or
  `reasoning_effort` — is checked on the effective values (preset overlaid
  by explicit options; an effort without a model inherits the generation
  default model). A restricted effort requires the same owner request or
  approval in the calling session, else `astra_max_approval_required`.
  Owner-configured Tools pins and options, and a human's own live option
  changes, are owner choices and are not gated.
- Owner delegation priorities never auto-select a restricted effort.
- Routine reviews keep refusing anything above their tier
  (`preset_outside_tier`), so a routine review cannot name 6.3 `high`.

### Retiring 6.2 for new work

- A fresh managed call (review, design review, analysis, context ask) whose
  explicit preset, Tools-pinned preset or custom option map resolves to a
  `gpt-6.2-*` model, or names a retired Codex preset ID (`sol-6-2-*`,
  `astra-medium`, `astra-max`, `luna-6-max`), is refused with
  `model_retired` and a hint naming the `astra-6-3-*` replacement.
  Automatic routing for fresh Codex calls drops 6.2 presets from the
  candidate pool.
- Agent-chosen configuration naming such a preset or model (the paths
  listed under Restricted efforts) is refused the same way; an agent may
  still change the effort of a running 6.2 session without changing its
  model.
- Stored delegation priorities that name only Codex `sol` fall back to
  `astra-6-3-medium` instead of failing with `invalid_preset`.
- Continuations (`conversation: continue`) of an existing child are never
  refused or substituted for being on 6.2: they resolve the child's recorded
  preset on the child's pinned generation exactly as before.
- Running sessions keep their pinned Plugin generation; no Machine or
  session maintenance is part of this change.
- Without a Skill Config the table no longer covers 6.2 generations, so the
  legacy fallback for a pinned 6.2 Codex child keeps the routine ceiling
  (Astra low/medium family/effort bound): a 6.2 `astra-max` child still gets
  `preset_outside_tier` on a routine continuation, while `sol-6-2-*` and
  `astra-medium` children continue. The route preview locks a continued
  child pinned to a retired model to its preset, matching live admission.
- A legacy Astra Max child whose only authorization was the removed
  `["astra"]` reviewer-list bypass needs a fresh owner approval to continue.
- `ReviewPreferences` default `gpt` = `["astra"]`. Stored lists containing
  `sol` stay valid; at read time `sol` is ignored for Codex reviewer pools
  (an empty result means `["astra"]`). Skill Config validation keeps
  accepting stored `sol` rows; they match no 6.3 preset and fall through to
  the table.

### Consequence: same-model exclusion

A review never runs the caller's own model family. A Codex caller on 6.3
Astra therefore gets no Codex reviewer (`same_model`) and should use another
vendor's reviewer, as the existing rule already requires for same-family
callers. Analysis's `avoid_same_family` stays a preference: when the chosen
Provider offers only the caller's family, the routed `astra-6-3-low` preset
is used rather than the unrouted native default.

### Guidance

Controller guidance (`selection.rs` GUIDANCE), gate and decline messages,
`docs/review-routing.md`, `docs/managed-agent-calls.md`, `AGENTS.md` "Review
risk", Web approval copy, Matrix skill bodies, and Columbus
`AGENTS.md`/`CLAUDE.md`/`conventions/review.md` stop recommending Sol Max and
describe the 6.3 tiers and restricted efforts.

## Migration / Compatibility

- Design review `call-jmadxs42` (routine, one round) raised 11 findings.
  Fixed: models.json facts (5), 6.2 continuation ceiling and preview lock
  (6), question-is-not-consent (7), delegation fallback and restricted
  filtering (8), same-family analysis fallback (11), agent configuration
  writes (2, explicit options and configure writes). Dismissed with
  rationale: Tools pins/options are owner configuration and an explicit
  `custom:` preset cannot reach admission (prepare_target requires a signed
  ID), so (1) and (10) do not open a path; continuing an approved analysis
  child keeps that approval as before; (9) an owner pin is owner
  authorization under req-rk3cqs; (4) the owner fixed the Plugin-first
  order, the window is minutes and agents only learn the new IDs from the
  Controller guidance released right after; (3) swarm workers are bound to
  their coordinator's generation by design and new coordinators start on
  6.3, so only already-running 6.2 swarms keep 6.2 workers (known limit).

- Release order: Codex Plugin first (hawk, ovh, falcon; not macbook-air),
  then the Controller. A Controller whose table names only 6.3 rows on a
  Machine still on an older generation falls back to the legacy family order
  minus 6.2 presets, so fresh Codex calls there find no preset rather than a
  6.2 one; macbook-air is intentionally not upgraded.
- Delegations or analyses with no preset on an old generation would still
  start the old generation's native default; this is limited to Machines not
  upgraded (macbook-air) and is out of scope.
- `doc_translation` keeps its own owner-configured model preference
  (`gpt-6-luna`); it is not a spawn routed by these tables.
- `matrix-pi-openai` and other non-Codex Providers are unchanged.

## Delta

### MODIFIED req-e1000d @ sha256:87d6653836be: Bounded review selection

Managed review selection enforces risk and effort tiers, not just requested
preset names. Continued reviews remain within the declared tier; review
policy and allowed call targets are separate from model evidence. A stored
reviewer family the current generation no longer signs (Codex `sol`) is
ignored rather than invalidating stored preferences.

Source: `components/server-runtime/src/server/managed_calls/selection.rs`.

- Verified-by: `test:components/server-runtime/src/server/managed_calls/selection.rs::routing_tiers_choose_and_bound_reviewers_within_the_family_lists`
- Verified-by: `test:components/server-runtime/src/server/managed_calls/selection.rs::a_continued_review_round_stays_inside_its_declared_tier`

### ADDED req-cx63ra: Codex new work runs GPT-6.3-Astra only

The Codex Plugin signs only `gpt-6.3-astra` presets (`astra-6-3-<effort>`),
defaults to `medium`, and Codex routing rows name only `gpt-6.3-astra`:
review routine `medium` (explicit `low`/`medium`), review high `high`,
economy, analysis and context ask `low`, delegation routine/elevated
`medium` and critical `high`. Fresh managed calls and agent-created sessions
that name a `gpt-6.2-*` model or a retired Codex preset are refused with
`model_retired`; continuations of existing children resolve their recorded
preset on the child's pinned generation and are never refused or
substituted for being on 6.2.

- Verified-by: test:components/server-runtime/src/server/managed_calls/selection.rs::codex_routing_uses_only_astra_6_3_tiers
- Verified-by: test:components/server-runtime/src/server/managed_calls/selection.rs::fresh_codex_calls_refuse_retired_6_2_models
- Verified-by: test:components/server-runtime/src/server/managed_calls/selection.rs::a_6_2_review_child_continues_without_substitution

### ADDED req-cx63rb: Astra efforts above high need explicit human approval

Any Astra effort other than `low`, `medium`, `high` or unset is restricted:
it is never chosen automatically, and a review, analysis or agent-created
session naming it is admitted only on an explicit human request or approval
(chat request or approval in the owner turn, or Matrix UI `Allow once`);
otherwise it is refused with `astra_max_approval_required`. Owner reviewer
preferences never bypass the gate.

- Verified-by: test:components/server-runtime/src/server/managed_calls/coordinator/astra_gate.rs::restricted_efforts_cover_everything_above_high
- Verified-by: test:components/server-runtime/src/server/managed_calls/coordinator/astra_gate.rs::classifies_positive_negated_conditional_and_non_max_astra_mentions

### ADDED req-cx63rc: Path-derived risk never selects Codex's critical row

In route resolution, Codex reaches its `critical` class row only from a
declared `high`/`critical` risk with a category and a non-empty reason; a
class raised only by repository risk-profile paths is capped at `elevated`
for Codex and reported as a hint, while other Providers' classes are
unchanged.

- Verified-by: test:components/server-runtime/src/server/managed_calls/selection/resolve.rs::codex_caps_path_derived_critical_at_elevated

## Verification

- Verified-by: check:check-compact
- Verified-by: manual:After release, calls.capabilities on Hawk shows Codex review routine astra-6-3-medium, high astra-6-3-high, analysis astra-6-3-low; a restricted preset without approval and a 6.2 preset on a fresh call are refused
