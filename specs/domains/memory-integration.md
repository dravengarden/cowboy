---
description: Read before changing Zion memory delivery, relay routing, project/executor binding, fail-open budgets or how Provider adapters disable native memory.
---

# Zion memory integration

Zion owns long-term memory: extraction, consolidation, retrieval, revision,
forgetting and checkpointing. It is a separate product, not a Matrix table or
Controller endpoint. Matrix owns only bounded delivery:

- `@cowboy/memory-client` for the signed Codex, Claude and Antigravity adapters;
- the worker's `src/acp_memory.rs` for Providers without an adapter;
- the Machine and Controller relays.

Background is in `docs/architecture/08-memory.md` and
`docs/matrix-memory.md`.

### req-6d3m8a: Memory never fails a turn

Every memory failure degrades to a turn without memory. No error reaches the
model, and there is no stale-cache or native-memory fallback.

| Budget | Value |
|---|---|
| Single exchange | 2 s local, 4 s through the relay (worker: 4 s) |
| Recall delay before a user turn | at most 5 s, then an unavailable marker |
| Delay to save a completed turn | at most 1 s |
| Breaker after silence | 30 s; one outage costs one wait, not one per turn |

- Only silence opens the breaker. A refusal about the request is a healthy
  answer: the relay drops 400/403/404/413 and keeps 401/408/429/5xx.
- Completed observations wait in a private (0600) bounded outbox of 512
  files during an outage. Each is delivered once after recovery, then
  retired. Already-acknowledged evidence is never replayed.

- Verified-by: `test:components/memory-client/index.test.mjs::no memory failure reaches the agent`
- Verified-by: `test:components/memory-client/index.test.mjs::a stalled service delays a turn by a bounded time`
- Verified-by: `test:components/memory-client/index.test.mjs::an outage costs one wait, not one per turn`
- Verified-by: `test:components/memory-client/index.test.mjs::outage retains completed turns for restart delivery without stale recall`
- Verified-by: `test:components/memory-client/index.test.mjs::current evidence is delivered once despite concurrent flush, then retired on receipt`
- Verified-by: `test:components/memory-client/index.test.mjs::context failure does not replay already acknowledged user evidence`
- Verified-by: `test:src/acp_memory.rs::an_outage_keeps_the_turn_and_its_evidence_and_recovers`
- Verified-by: `test:src/acp_memory.rs::a_stalled_service_holds_a_turn_for_a_bounded_time`
- Verified-by: `test:src/acp_memory.rs::a_dead_relay_and_an_unwritable_outbox_are_survivable`
- Verified-by: `test:src/acp_memory.rs::only_refusals_about_the_request_are_dropped`

### req-6d3m8b: Remote Machines reach memory through the relay

A Machine with a local Zion binding talks to it directly. Every other Machine
uses a per-session loopback relay to the home Machine over its authenticated
Controller connection. No other Machine holds a backend credential.

- Only backend routes and protocol headers are relayed. Oversized bodies are
  refused.
- Relay tokens name their session and survive a restart.
- A lost uplink answers 503 at once and queues nothing.
- An admission refusal returns a non-cacheable 403 or 410 and never falls
  back to cached discovery.

- Verified-by: `test:components/memory-client/index.test.mjs::a Machine without a local backend uses the session's relay`
- Verified-by: `test:components/wire/src/machine_protocol/memory_relay.rs::only_backend_routes_are_relayed`
- Verified-by: `test:components/wire/src/machine_protocol/memory_relay.rs::only_protocol_headers_are_relayed`
- Verified-by: `test:components/wire/src/machine_protocol/memory_relay.rs::oversized_bodies_are_refused`
- Verified-by: `test:components/machine/src/memory_relay.rs::tokens_name_their_session_and_survive_a_restart`
- Verified-by: `test:components/machine/src/memory_relay.rs::a_lost_uplink_answers_at_once`
- Verified-by: `test:components/machine/src/memory_relay.rs::admission_403_denials_never_fall_back_to_cached_discovery`
- Verified-by: `test:components/server-runtime/src/server/memory_relay.rs::admission_refusals_return_non_cacheable_403_or_410_and_outages_return_503`

### req-6d3m8c: Binding identity is authoritative, not claimed

The logical project comes from explicit home-Machine mappings, so one
workspace is one project on every Machine. Task directory names are never
used.

- The home relay replaces any client-claimed binding with the identity the
  Controller derives from its own session record.
- Only `X-Zion-Binding` carries the authoritative binding. Neither the
  binding header nor backend credentials travel over the Controller relay.
- The client refuses a project, Machine or session ID outside the allowed
  character set. The home relay passes an unmapped or ambiguous workspace
  through by its own ID. Either way the Zion server fixes user, Provider and
  runtime, and checks grants.
- A pending or mismatched colocated binding is rejected.

- Verified-by: `test:components/memory-client/index.test.mjs::logical project identity spans Machines and ignores task directory names`
- Verified-by: `test:components/machine/src/memory_relay.rs::a_workspace_is_one_project_on_every_machine`
- Verified-by: `test:components/machine/src/memory_relay.rs::a_client_cannot_claim_another_binding`
- Verified-by: `test:components/machine/src/memory_relay.rs::memory_backend_requests_set_only_zion_binding_from_the_authoritative_identity`
- Verified-by: `test:components/server-runtime/src/server/memory_relay.rs::colocated_binding_resolves_memory_identity_and_rejects_pending_or_mismatched`

### req-6d3m8d: Executor and child sessions are restricted

- Under executor-v1 delegation, recall is skipped unless explicitly opted
  in. Turn segmentation and user observation are preserved.
- The child read-only gate blocks Zion memory mutations, and independently
  admits only read operations under either Matrix control-plane spelling.
- A Matrix assignment target that is fenced or incomplete is refused before
  the relay.

- Verified-by: `test:plugins/codex/runtime/launch.test.mjs::shouldSkipDelegationMemoryRecall skips under executor-v1 unless explicitly opted in`
- Verified-by: `test:plugins/codex/runtime/launch.test.mjs::handleTurnStartMemory preserves turn segmentation and user observation when delegation skips recall`
- Verified-by: `test:src/worker_execution/read_only_gate.rs::child_extension_allowlist_blocks_cowboy_execute_and_memory_mutations`
- Verified-by: `test:src/worker_execution/read_only_gate.rs::both_control_plane_spellings_have_identical_child_and_memory_policy`
- Verified-by: `test:components/server-runtime/src/server/memory_relay.rs::matrix_assignment_target_refuses_fenced_or_incomplete_targets_before_relay`

### req-6d3m8e: Enrollment and descriptors fail closed

A standard adapter has Zion memory only when its private session descriptor
names Plugin ID `zion` and protocol `zion_http_v1`. Its local binding is refused
unless every condition holds:

- the Provider is `codex` or `claude`;
- the binding is at `$XDG_CONFIG_HOME/cowboy/memory/zion/<client>.json`,
  private (0600), owned by the user and not a symlink;
- the schema is 1 and the token is well-formed;
- the endpoint is HTTPS or loopback HTTP, with no userinfo, query, hash or
  path.

A malformed, missing or non-private session descriptor disables extensions.
A missing local binding may use the descriptor's session relay; an invalid
binding never selects another credential. There is no standalone enrollment
or legacy binding path. Credentials never leave the session. The only memory
MCP server is `zion` and its exact tools are `memory_search`, `memory_get`,
`memory_put` and `memory_forget`. Memory IDs and resources are Zion-owned
opaque identifiers (`mem-xxxxxxxx`, `zion://`).

Tools documents use the canonical `memory` switch key. A startup migration
rewrites old persisted documents and their matching digest-bound call budgets
together; the runtime API does not accept the old key.

- Verified-by: `test:components/memory-client/index.test.mjs::host configuration refuses wrong Provider, insecure transport and symlinks`
- Verified-by: `test:components/memory-client/index.test.mjs::descriptor file must be private`
- Verified-by: `test:components/machine/src/memory_relay.rs::memory_home_binding_reads_only_zion`
- Verified-by: `test:src/acp_memory.rs::credentials_never_leave_the_session`
- Verified-by: `test:components/memory-client/index.test.mjs::session extensions require Zion and apply the session's switches`
- Verified-by: `test:components/memory-client/index.test.mjs::Zion publishes only its four tools and sends only its binding header`
- Verified-by: `test:components/store/src/store/memory_settings_migration.rs::sqlite_memory_tools_migrate_without_widening_or_losing_settings`

### req-6d3m8f: Standard adapters always disable native long-term memory

Zion is the only long-term memory for standard Codex and Claude sessions.
Their adapters turn native automatic memory off on every launch, whether or
not the session is enrolled in Zion and whether or not Zion opens, and never
read or rewrite native memory databases. An inherited environment or user
configuration cannot turn it back on. A standard session running with native
automatic memory enabled is a defect.

- Codex is started with `memories.generate_memories=false` and
  `memories.use_memories=false`.
- Claude Code gets `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`, applied after the
  inherited environment.

Running sessions keep their recorded Plugin generation.

- Verified-by: `test:plugins/codex/runtime/launch.test.mjs::codex manifest declares signed delegation_profiles.executor_v1 without disabling hooks or plugins`
- Verified-by: `test:tools/memory-provider.test.mjs::standard Claude launches always disable native automatic memory`

### req-6d3m8g: Provider variants stay isolated

The worker bridges memory only for Providers without a signed adapter:
`grok`, `deepseek-harness`, `claude-deepseek`, `codex-deepseek`,
`matrix-pi-deepseek`, `matrix-pi-openai` and `matrix-pi-gemini`. Their native
memory is left as it is.

- The standard adapter enrollment never overrides disabled extensions or
  enrolls an isolated variant in its own credential/binding scope; the
  separately admitted worker descriptor remains its own boundary.
- Isolated variants never read standard Codex/Claude Zion configuration or
  stores.

- Verified-by: `test:src/acp_memory.rs::only_packages_without_an_adapter_are_bridged`
- Verified-by: `test:components/memory-client/index.test.mjs::a Zion enrollment never overrides disabled extensions or enrolls an isolated Provider`

### req-6d3m8h: Memory surfaces follow the home Machine protocol

The Controller gates relay surfaces by the home Machine protocol version:

| Home protocol | Surfaces |
|---|---|
| Below 62 | Baseline `/mcp` only (surface ID stripped); other surfaces fail closed with `memory_home_machine_upgrade_required` |
| 62–70 | The direct v1 split path is preserved; direct v2 is blocked |
| 71 and later | Direct v1 and v2 are unified on `/mcp` |

These are internal Matrix relay wire assignments; the current home Machine
always calls Zion at `/mcp`. Retained Zion descriptors and Machine-private
relay requests using `/mcp/direct` normalize to `/mcp`, including after a Machine
restart. The retired Blitz path is refused even when discovery is cached.
Neither retired path exists at Zion itself. Historical experiment labels
are not additional Zion backends.

- Verified-by: `test:components/server-runtime/src/server/memory_relay.rs::pre_62_home_machine_strips_baseline_surface_and_rejects_non_baseline_surfaces`
- Verified-by: `test:components/server-runtime/src/server/memory_relay.rs::protocol_62_to_70_home_preserves_direct_v1_split_path_and_blocks_direct_v2`
- Verified-by: `test:components/server-runtime/src/server/memory_relay.rs::protocol_71_home_unifies_direct_v1_and_direct_v2_on_mcp`
- Verified-by: `test:components/machine/src/memory_relay.rs::retired_blitz_path_is_refused_even_with_cached_discovery`
- Verified-by: `test:components/machine/src/memory_relay.rs::retained_direct_mcp_url_survives_machine_restart`

### req-wk378j: Memory is fallible history, not product or instruction authority

Zion is a separately versioned product with its own instance storage,
access/grant policy, journal and checkpoints. Matrix neither owns the
memory data nor the native agent's conversation, compaction or authentication.
Recall is bounded historical evidence and never outranks current user/repo
instructions or observed state. Authoritative project guidance belongs in
AGENTS.md, docs, tests and hooks; reusable procedures belong in skills.
Internal recall markers/context must not be learned again as new user
observations. Do not infer successful retrieval from a cached result after
a failure (req-6d3m8a).

Source: `components/memory-client/index.mjs`, `src/acp_memory.rs`,
`docs/matrix-memory.md`, repository AGENTS.md.

- Verified-by: `test:components/memory-client/index.test.mjs::historical and current recall headers are both excluded from observations`
- Verified-by: `test:components/memory-client/index.test.mjs::outage retains completed turns for restart delivery without stale recall`

### req-v2ck1p: Recall and observations follow the exact session's delivery path

Signed standard Codex and Claude adapters use the bounded memory client;
Antigravity's client can exchange through the worker's scoped relay (or the
admitted colocated/native relay, when applicable). The worker bridge handles
only Providers for which it is the explicitly supported client, without
opening another Provider's homes. Enrollment and Tools switches govern
recall, tools and public turn observations independently; disabled recall
does not require disabling a separately admitted observation stream.
An executor that skips recall still preserves user observation/turn
segmentation; a managed read-only session does not gain mutation authority.
The backend credential stays on the home Machine; in-flight or completed
observations are queued only through the existing bounded private outbox,
not the Controller's database or another session's identity.

Source: `components/memory-client/index.mjs`,
`components/provider-runtime/packages/antigravity-acp/memory.mjs`,
`src/acp_memory.rs`.

- Verified-by: `test:components/memory-client/index.test.mjs::recall off sends no context request; tools off omits the write hint`
- Verified-by: `test:components/memory-client/index.test.mjs::recall works for a backend that does not observe`
- Verified-by: `test:components/provider-runtime/packages/antigravity-acp/extensions.test.mjs::the memory client's requests reach the worker without a credential`
- Verified-by: `test:plugins/codex/runtime/launch.test.mjs::handleTurnStartMemory preserves turn segmentation and user observation when delegation skips recall`
