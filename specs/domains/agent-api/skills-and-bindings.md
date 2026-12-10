---
description: Read before changing native-first capability discovery, built-in skills, agent tool policy, MCP bindings or local Operator access.
---

# Skills, capabilities and bindings

### req-g10007: Native-first capability exposure

Capability policy combines Service Provider/run-mode defaults with session
overrides, then hard runtime fences. Colocated bindings count as native.
Background commands compensate only for split Antigravity execution;
neither broad selectors nor overrides widen this boundary. Disabled
capabilities remain unavailable; discovery and admission must agree.

Source: `components/server-runtime/src/server/capability_exposure.rs`,
`components/server-runtime/src/server/agent_tools.rs`.

- Verified-by: `test:components/server-runtime/src/server/capability_exposure/tests.rs::commands_cannot_widen_beyond_antigravity_remote`
- Verified-by: `test:components/server-runtime/src/server/capability_exposure.rs::capability_exposure_treats_colocated_binding_as_native`
- Verified-by: `test:components/server-runtime/src/server/agent_tools.rs::discovery_refuses_what_admission_refuses`

### req-g10008: Agent tools may narrow but not self-widen

Agent policy respects the parent lineage and admitted call targets. A
partial session override preserves unrelated settings; null restores
defaults. Agents cannot increase their per-turn limit or shed inherited
restrictions by defaults or continuation.

Source: `components/server-runtime/src/server/agent_tools.rs`,
`components/server-agent-api/src/server/agent_api/control.rs`.

- Verified-by: `test:components/server-runtime/src/server/agent_tools.rs::sessions_override_only_what_they_name_and_policy_limits_hold`
- Verified-by: `test:components/server-agent-api/src/server/agent_api/control_tests.rs::an_agent_may_lower_but_never_raise_its_calls_per_turn_limit`
- Verified-by: `test:components/server-agent-api/src/server/agent_api/control_tests.rs::agents_cannot_shed_tools_through_defaults_or_continuations`

### req-g10009: Immutable built-in skills, live configuration

The built-in catalog embeds five skill bodies: review, prepare-delegation,
dispatch-plan, perf and upgrade. Resource identity is content-addressed;
descriptor and body digest derive from the exact embedded bytes.
`/matrix:` is canonical and `/cowboy:` remains compatible.

- Discovery returns private cache metadata (TTL five minutes).
- Load pairs the immutable body with a separate live config revision;
  unmigrated review configuration retains legacy-tools routing.
- A prompt requests one skill load, retaining explicit user instructions
  over defaults. Encoded load and prompt budget is 14,336 bytes.

Source: `src/cowboy_skills_catalog.rs`, `src/cowboy_skills_catalog/`,
`components/server-agent-api/src/server/agent_api/skills_reads.rs`.

- Verified-by: `test:src/cowboy_skills_catalog.rs::static_digests_and_resource_identity_are_exact`
- Verified-by: `test:src/cowboy_skills_catalog.rs::analytical_skills_fit_their_raw_and_encoded_load_budgets`
- Verified-by: `test:src/cowboy_skills_catalog.rs::prompts_use_a_single_load_and_preserve_an_explicit_request`

### req-g1000a: User MCP binding is an explicit placement-bound grant

Relay admission requires an explicit current binding and matching runtime
placement. Policy updates compare the current epoch; revoke and restore
must not revive prior admissions. Revalidate at delivery, including owner,
workspace and launch identity. Launch must not silently discard configured
bindings.

Source: `components/server-runtime/src/server/mcp_bindings/authority.rs`,
`components/server-runtime/src/server/mcp_bindings/launch.rs`.

- Verified-by: `test:components/server-runtime/src/server/mcp_bindings/tests.rs::explicit_binding_and_runtime_placement_are_required`
- Verified-by: `test:components/server-runtime/src/server/mcp_bindings/tests.rs::revoke_and_restore_identical_policy_never_revives_old_admissions`
- Verified-by: `test:components/server-runtime/src/server/mcp_bindings/tests.rs::delivery_revalidation_rejects_changed_owner_workspace_and_managed_sessions`
- Verified-by: `test:components/server-runtime/src/server/mcp_bindings/tests.rs::configured_mcp_launch_never_silently_drops_bindings`

### req-g1000b: Local Operator authority is host-owned

A checkout or HTTP header does not grant local Operator authority.
The private Unix endpoint requires explicit, revocable host delegation
bound to the current policy identity. Reject unsafe file ownership,
permissions or malformed policy. Install operations require exact version,
digest and durable operation identity.

Source: `src/local_operator.rs`.

- Verified-by: `test:src/local_operator/tests.rs::host_grant_is_explicit_private_revocable_and_epoch_bound`
- Verified-by: `test:src/local_operator/tests.rs::host_policy_refuses_symlinks_hardlinks_wrong_schema_and_shared_directories`
- Verified-by: `test:src/local_operator/tests.rs::install_cli_requires_a_version_digest_and_durable_operation_identity`

### req-g1000c: Compact silent discovery and fixed native guidance

The resident catalog stays within its 8 KiB budget including instructions.
Session startup freezes the tool surface; stateless discovery and legacy
initialize share it. No tool is advertised outside a session.
Unavailable fallback capabilities return fixed native-family guidance
rather than injecting per-session capability instructions into prompts.
JSON-RPC notifications remain silent.

Source: `src/agent_mcp.rs`, `src/agent_mcp/discovery.rs`,
`components/server-runtime/src/server/capability_exposure.rs`.

- Verified-by: `test:src/agent_mcp/discovery.rs::resident_tools_and_compatibility_aliases_pass_static_audit_and_budget`
- Verified-by: `test:src/agent_mcp/tests.rs::stateless_discovery_and_historical_initialize_use_one_surface`
- Verified-by: `test:src/agent_mcp/tests.rs::malformed_requests_reply_and_notifications_stay_silent`
- Verified-by: `test:components/server-runtime/src/server/capability_exposure/tests.rs::fixed_refusals_use_native_family_and_mode`
