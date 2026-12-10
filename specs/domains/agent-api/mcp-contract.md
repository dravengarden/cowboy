---
description: Read before changing Matrix MCP discovery, bounded reads, effect admission, receipts or agent-facing identity.
---

# Matrix MCP contract

### req-g10001: Canonical names and compatible aliases

The four MCP tools share the same gateway, validation, result envelope
and wait classification across canonical `matrix_*` and legacy
`cowboy_*` names.

| Tool suffix | Contract |
| --- | --- |
| status | Current session and capability view |
| read | Scoped help or composed read program |
| execute | Explicit action and stable operation identity |
| receipt | Recover existing outcome without running a program |

The sessionless shim advertises no tools. Read discovery remains available
on compatible older Machines even when actions are unavailable.

Source: `src/agent_mcp.rs`, `src/agent_mcp/discovery.rs`.

- Verified-by: `test:src/agent_mcp/tests.rs::matrix_and_cowboy_tools_share_validation_and_peer_wait_classification`
- Verified-by: `test:src/agent_mcp/tests.rs::matrix_and_cowboy_tools_route_through_one_gateway_child`
- Verified-by: `test:src/agent_mcp/tests.rs::outside_a_session_nothing_is_advertised`
- Verified-by: `test:src/agent_mcp/tests.rs::discovery_uses_the_controller_and_older_machines_keep_only_read_tools`

### req-g10002: Read composition and scoped discovery

Help is current Controller discovery, not an independent Machine catalog.
Discover only the needed domain, reuse its revision, and return compact
projections rather than whole catalogs or receipts. Read programs compose
typed operations, without network or filesystem access or unbounded time.
Both Matrix and legacy SDK globals retain the same semantics.

Source: `src/agent_mcp/discovery.rs`,
`components/server-agent-api/src/server/agent_api/sandbox.rs`,
`components/server-agent-api/src/server/agent_api/control.rs`.

- Verified-by: `test:components/server-agent-api/src/server/agent_api/tests.rs::a_typed_program_composes_calls_and_returns_only_its_result`
- Verified-by: `test:components/server-agent-api/src/server/agent_api/tests.rs::the_runtime_has_no_network_files_or_unbounded_time`
- Verified-by: `test:components/server-agent-api/src/server/agent_api/tests.rs::blitz_sandbox_preserves_cowboy_sdk_proxies_aliases_and_budgets`
- Verified-by: `test:components/server-agent-api/src/server/agent_api/control_tests.rs::discovery_and_receipts_do_not_dump_the_whole_catalog_or_result`

### req-g10003: Explicit effect and durable receipt

An admitted control write survives a caller disconnect. Admission keys
the operation by owner and parent session and compares its request digest.
Same operation and digest reuses the receipt; conflicting input is refused.
A pending/unknown outcome is not success; recover the original operation
rather than retrying under a new identity. Current authority is checked
before returning a replay receipt.

Source: `components/server-agent-api/src/server/agent_api/control/apply.rs`.

- Verified-by: `test:components/server-agent-api/src/server/agent_api/control_tests.rs::slow_admitted_writer_survives_the_short_submission_reply`
- Verified-by: `test:components/store/src/store/agent_api_operations.rs::concurrent_submission_crash_and_receipt_are_owner_and_parent_scoped`
- Verified-by: `test:components/store/src/store/agent_api_operations.rs::reopened_store_keeps_pending_uncertain_and_completed_non_replayable`
- Verified-by: `test:components/server-agent-api/src/server/agent_api/control_tests.rs::peer_wait_replay_keeps_legacy_operation_identity`

### req-g10004: Bounded projections retain continuation evidence

Large results are explicit partial projections, not silently truncated
successes. Receipt windows and transcript pages preserve continuation
positions; text offsets preserve Unicode. A filtered empty page may still
advance the cursor.

Source: `components/server-agent-api/src/server/agent_api/result_window.rs`,
`components/server-agent-api/src/server/agent_api/event_reads.rs`,
`components/server-agent-api/src/server/agent_api/json_reads.rs`.

- Verified-by: `test:components/server-agent-api/src/server/agent_api/tests.rs::large_text_pages_preserve_unicode_and_signal_the_exact_continuation`
- Verified-by: `test:components/server-agent-api/src/server/agent_api/tests.rs::filtered_empty_transcript_pages_still_advance`
- Verified-by: `test:components/server-agent-api/src/server/agent_api/tests.rs::transcript_continuations_do_not_skip_messages_inside_tool_spans`

### req-g10005: Agent-facing short identifiers (CR-13)

Mint opaque non-secret identifiers with lowercase Crockford Base32
(`0123456789abcdefghjkmnpqrstvwxyz`), prefixed by entity kind.
Body tiers are 6, 8 and 10 characters (30, 40 and 50 bits).
Use OS randomness or contiguous leading digest bits. Do not apply this
format to credentials, capabilities or native Provider identities.
Legacy IDs remain valid; the new mint shape is not a lookup validator.

Source: `components/store/src/model/short_id.rs`, `src/protocol_contract.rs`.

- Verified-by: `test:components/store/src/model/short_id.rs::alphabet_is_exact_and_excludes_ambiguous_letters`
- Verified-by: `test:components/store/src/model/short_id.rs::deterministic_ids_use_contiguous_leading_bits`
- Verified-by: `test:components/store/src/model/short_id.rs::random_mints_have_exact_shape_and_cover_all_bits`
- Verified-by: `test:src/protocol_contract.rs::short_ids_and_legacy_ids_pass_existing_wire_validators`

### req-g10006: Identity reservation and creation order are independent

Reserve a new session ID against both live sessions and durable reserved
identities, including removed sessions. Keep creation order in
`created_at_ms`, stamped once with a monotonic logical millisecond step
and restored from durable metadata; never infer recency from random IDs.

Source: `src/core/session_ids.rs`.

- Verified-by: `test:src/core/session_spawn_tests.rs::new_spawns_filed_out_of_order_follow_creation_stamps_not_crockford_ids`
- Verified-by: `test:src/core/session_spawn_tests.rs::legacy_unstamped_spawns_keep_counter_order_when_filed_out_of_order`
