# Consolidate Provider platform, uninstall and account acceptance contracts

## Goal and boundaries

Finish the CR migration deferred by `chg-k8xvn6`. Preserve present-day
behavior and still-intended acceptance criteria, not the historical version
matrix or obsolete rollout bans. This is a documentation consolidation only:
no changes to binaries, Plugin versions, admission gates, accounts, credentials,
deployment, or stored data; no new uninstall or recovery authority. The current
implementation reviewed is the cleanup base `5d6cdc055` plus incoming
`origin/main` `bfef69152d736cac601772e0c958d3169c0a52c1`.

The final baseline also includes `68fa6edae9e525ce66d550eb02c406847f5a7e8f`
(a session-mutation-actor planning/acceptance update; no code or Living
Spec target changed).

The three coordinated drafts (`chg-3tc14c`, `chg-2naya1`, `chg-913f1h`)
own disjoint requirement IDs and Living Spec files. Area overlap reflects
shared code boundaries, not a competing proposed requirement. Integrate and
close them individually after approval, and do not stub the shared
`docs/requirements.md` until all three sets of deltas are present. Do not
touch the unrelated active model-routing change.

## Target allocation (integration after approval)

For this multi-target package, integrate the full delta bodies into their
listed files explicitly (or use the corresponding target-specific integration
path); do not apply all additions to the first target. Preserve all other IDs
and text.

| Target | Requirement IDs |
| --- | --- |
| `specs/architecture/platform-releases.md` | req-yc7gms, req-cf7f0c |
| `specs/domains/plugin-releases.md` | req-5r8c2a, req-5r8c2c, req-51wfre, req-9qmpw8 |
| `specs/domains/provider-contracts.md` | req-6m3v9d |
| **New** `specs/domains/plugin-uninstall-lifecycle.md` | req-phr0gt, req-e3kjct, req-d3j41r, req-f6xp3d, req-pxxf22, req-abhkgn |
| `specs/domains/session-deletion-lifecycle.md` | req-6d2x7f |
| **New** `specs/domains/accounts/provider-account-admission-and-acceptance.md` | req-wnx0qs, req-9e1sep, req-68fdks, req-hem4x7, req-b826me, req-z3w7sn, req-tz2gen, req-zvd62w, req-9d9b13 |

New files are proposed here, not prematurely admitted as Living Specs. On
integration create the following top-level titles and description frontmatter,
append their paths to the indicated existing `areas.*.specs` arrays in
`specs/vasco-spec.ts`, and regenerate the Living Spec auto-index:

| File / title | Description / register in areas |
| --- | --- |
| `specs/domains/plugin-uninstall-lifecycle.md` — Plugin uninstall lifecycle | Read before changing Plugin uninstall confirmation, durable intent, compensation or receipt-based resolution. / providers, state, execution |
| `specs/domains/accounts/provider-account-admission-and-acceptance.md` — Provider account admission and acceptance | Read before changing named-account identity, credential admission, browser ownership, revocation or release acceptance. / accounts, providers |

Do not raise `maxLines: 300` or `maxReqs: 25`. The focused uninstall and
account documents keep the existing Plugin and account specifications below
those limits, without splitting a transaction's invariant across many files.

## Source disposition and CR crosswalk

This table is the reviewed migration inventory and the basis of the historical
pointer table. The ADDED blocks propose new `req-` IDs and MODIFIED blocks preserve the
existing IDs. Other IDs are existing canonical requirements. For areas not owned here,
the indicated IDs are in the companion execution or Web draft.

| Legacy section | Canonical requirements after all three integrations | Reconciliation |
| --- | --- | --- |
| Authority | req-4p2k7a, req-4p2k7b, req-4p2k7c; req-5r8c2d; req-a8k3sf, req-a8k3sp; req-rr1c01, req-rr1c06 | Closed drivers, core ownership, independent placement, mandatory authenticated transport; transitional proposals remain explanatory, not a parallel authority. |
| Lazy session residency | req-ydt3st, req-69cxxv, req-9z05jr, req-4rnzs5; req-6d3c5c, req-6d2x7a | Phase-one shells and bounded tail reads are real; full index/resident split, eviction and paged child/Trash projection are owner-intended target, not shipped. See execution draft. |
| OVH Remote deployment invariants | req-e10002, req-e10003, req-e1000a (the last in turns); req-cw7b02; req-q4fgdy | Preserve authenticated placement, runtime/target ownership and accurate context; operations/infrastructure own route policies and audits. |
| Reboot convergence | req-4p2k7h, req-e10003, req-e10004, req-e1000b, req-wjm7f3 | Retain the convergence invariant; missing boot acceptance evidence is not proof. |
| State ownership | req-4p2k7a, req-4p2k7b, req-4p2k7c, req-5r8c2a, req-5r8c2d, req-5r8c2e, req-a8k3sn, req-a8k2pb, req-a8k2pf, req-wnx0qs, req-e10001, req-e10002, req-cw7b01, req-cw7b02, req-cw7b03, req-cw7b09, req-6d3c5a | Exact owner/scope identities, including named accounts and native custody, replace the old provider-only ownership table. |
| Named Provider accounts: isolation acceptance | req-a8k2pa, req-a8k2pb, req-a8k2pc, req-a8k2pd, req-a8k2pe, req-a8k2pf, req-a8k2pg, req-a8k2ph, req-a8k2pj, req-a8k2pk, req-a8k2pm, req-a8k2pn (particularly pa–ph, pj–pn); req-a8k4ma, req-a8k4mb, req-a8k4mc, req-a8k4md, req-a8k4me, req-a8k4mf, req-a8k4mg, req-a8k4mh; req-a8k3sn; req-e10001; req-wnx0qs, req-9e1sep, req-68fdks, req-hem4x7, req-b826me, req-z3w7sn, req-tz2gen | Keep current admission, identity and evidence boundaries; distinguish portable scopes from native Claude, historical default-account compatibility, deliberate browser shares and actual release acceptance from superseded rollout narrative. |
| Antigravity consumer-subscription boundary | req-a8k2pa, req-a8k2pb, req-a8k2pe, req-a8k2pf, req-a8k2ph, req-a8k2pn, req-a8k4me, req-a8k4mf, req-a8k4mg, req-a8k4mh, req-e1000c, req-e1000d, req-g10007, req-g10008, req-zvd62w, req-9d9b13 | Retain recorded owner risk decision and latest vault-backed custody, current supported modes and controls; not a vendor permission claim. |
| CR-0: Integrations are versioned plugins over versioned components | req-5r8c2a, req-5r8c2b, req-5r8c2g, req-6m3v9b, req-4p2k7b, req-4p2k7c, req-cw7b10, req-v10001, req-v10002, req-v10007, req-6d3m8e, req-a8k3sg, req-rr1c06 | Generic lifecycle, typed extension kinds (including review extensions), exact component closure; old schema history is not current decoder limits. |
| CR-1: Matrix is Provider-agnostic | req-6m3v9a, req-6m3v9c, req-5r8c2a, req-4p2k7a | Core presentation and capability ownership, Provider-private protocol. |
| CR-2: Plugin is the product and installation unit | req-5r8c2a, req-5r8c2b, req-5r8c2e, req-6m3v9a, req-6m3v9b | Signed independent product unit and runtime dependencies. |
| CR-3: Every release is immutable and independently buildable | req-5r8c2b, req-5r8c2g, req-6m3v9b, req-yc7gms | Exact release identity and per-platform private runtime, no moving dependency ranges; build conformance. |
| CR-4: Matrix supplies the typed component library | req-6m3v9c, req-6m3v9d, req-wb8a08, req-dngjnt | Data-only typed presentation/slots, Matrix-owned sizing and interaction. |
| CR-5: Linked behavior remains type-safe | req-6m3v9d, req-6m3v9e, req-5r8c2c, req-5r8c2g, req-9qmpw8 | Preserve slot effect checking; actual ordinary GUI lifecycle is blocked with explicit handoff, not an install entitlement. |
| CR-6: Compatibility is derived and fail-closed | req-5r8c2b, req-5r8c2c, req-5r8c2g, req-6m3v9b, req-6m3v9e, req-4p2k7c, req-rr1c06, req-yc7gms | Generic + Agent inventories and validation; current release 8 / Plugin SDK 1.26, not protocol 7 as current version. |
| CR-7: Installation is dynamic and Machine-scoped | req-5r8c2d, req-5r8c2e, req-a8k4mk, req-51wfre, req-e3kjct | Catalog vs install, declared membership, exact target, serialized lifecycle, unknown receipt fencing. |
| CR-8: Authentication is Matrix Service-scoped | req-a8k3sn, req-a8k3sp, req-a8k2pa, req-a8k2pb, req-a8k2pc, req-a8k2pd, req-a8k2pe, req-a8k2pf, req-a8k2pg, req-a8k2ph, req-a8k2pj, req-a8k2pk, req-a8k2pm, req-a8k2pn, req-a8k4me, req-a8k4mf, req-a8k4mg, req-a8k4mh, req-wnx0qs, req-9e1sep, req-68fdks, req-hem4x7, req-b826me, req-z3w7sn, req-tz2gen | Service owns admission/metadata and permitted vaults; Claude native profiles and named account/Machine choice replace the old "no per-Machine sign-in" restriction. |
| CR-9: Sessions bind exact generations | req-e10001, req-e10006, req-e1000p, req-e1000s; req-wnx0qs | Native identity and auth-generation preservation, accepted idle updates, immutable account scope. |
| CR-10: Uninstall is explicit and recoverable for a bounded period | req-phr0gt, req-e3kjct, req-d3j41r, req-f6xp3d, req-pxxf22, req-abhkgn, req-6d2x7f | New focused contract: exact impact and confirmation, absolute purge deadline, journal and reader/writer floors, no optimistic compensation or inferred recovery. |
| CR-11: Release automation belongs to this repository | req-5r8c2f, req-g10009, req-4p2k7f, req-4p2k7g, req-cf7f0c, req-yc7gms | Built-in upgrade skill + versioned runbooks; independent authorizations and receipts. |
| CR-12: Trust is re-established at every boundary | req-5r8c2b, req-5r8c2c, req-5r8c2d, req-5r8c2g, req-a8k2ph, req-a8k3sn, req-a8k3sp, req-a8k3sq, req-a8k4mj, req-tz2gen, req-4083bv, req-n9s002 | Revalidate signed bytes, scopes and current authority; no credentials in presentation or diagnostic records. |
| CR-13: Agent-facing identifiers use short prefixed Crockford Base32 | req-g10005, req-g10006 | Existing short-ID and creation-order rules; do not rekey existing Provider accounts, secrets or legacy IDs. |
| Minimum acceptance suite | req-yc7gms, req-tz2gen, req-phr0gt, req-e3kjct, req-d3j41r, req-f6xp3d, req-pxxf22, req-abhkgn, req-6d2x7f, req-a8k2pf, req-a8k2pm, req-e10001 | Keep the release acceptance obligations, not a claim that every possible real-account or mixed-version lane is accepted. |
| Implemented migration boundary | req-4p2k7c, req-5r8c2a, req-5r8c2b, req-5r8c2c, req-5r8c2d, req-5r8c2e, req-5r8c2f, req-5r8c2g, req-6m3v9a, req-6m3v9b, req-6m3v9c, req-6m3v9d, req-6m3v9e, req-6m3v9f, req-6m3v9g, req-a8k3sf, req-a8k3sn, req-a8k2pa, req-a8k2pb, req-a8k2pf, req-e10001, req-e1000p, req-pxxf22 | Current contracts and their version sources own compatibility; historical schema/version snapshots go to Git history. |

Explicit incoming section fragments are preserved in the pointer stub,
not emulated by historical prose. The requirement-aware reader can also
resolve the existing CR aliases directly.

## Delta

### MODIFIED req-5r8c2a @ sha256:69e7a74981f6: Generic Plugin lifecycle (CR-0, CR-2)

One generic Plugin manifest defines the independently installed product;
Agent Provider is a typed payload, not a second lifecycle. Core owns signing,
Catalog, installation, upgrade, rollback and uninstall.

| Plugin kind | Contract boundary |
| --- | --- |
| Agent Provider | Native runtime, typed Provider contract |
| Authentication Provider | Controller-owned closed driver |
| Code intelligence | Separate Code runtime (Zed) |
| Workspace extension | Bounded workspace resource contract |
| Telemetry backend | Data-only ingestion contract; installation alone grants no egress |
| Memory backend / call profile | Data-only session extensions; placement and grants remain core |
| MCP server / Machine browser | Distinct typed runtime contracts |
| Review extension | Signed data-only Core review contract (req-rr1c06) |

The manifest declares exact ID, SemVer, kind, entry point and component
dependencies. Component dependencies are pinned by exact version. Shared code lives
in components rather than another Plugin's source. Component release schema 3
checks the actual transitive dependency closure; unchanged Plugins may retain
their prior release label only while exact inputs still match. Retiring a
first-party Plugin uses the explicit release removal record, never a rewrite
of historical releases. For memory, new publication, installation,
reactivation of a retained generation and enrollment admit only `zion`
with protocol `zion_http_v1` and tool names from the four-tool Zion catalog.
Previously signed `matrix_http_v1` packages remain decodable and verifiable
for Catalog inspection, Machine inventory, uninstall and retirement. The session must name the active backend in its private
descriptor; there is no implicit host enrollment.

Source: `components/plugin-sdk/src/lib.rs`,
`tools/check-plugin-components.ts`, `tools/plugin-component-closure.ts`.

- Verified-by: `test:components/plugin-sdk/src/lib.rs::manifest_rejects_ranges_and_duplicate_components`
- Verified-by: `check:plugin-check`
- Verified-by: `test:components/plugin-sdk/src/session_extension.rs::memory_contract_round_trips_zion_and_rejects_retired_enrollment`
- Verified-by: `test:components/server/src/plugin_catalog_tests.rs::catalog_inspects_historical_signed_matrix_memory_release`
- Verified-by: `test:components/machine/src/machine_plugins/retirement/tests.rs::historical_matrix_generation_handshakes_and_retires_but_cannot_be_used`
- Verified-by: `test:tools/immutable-publication_test.ts::a historically signed Zion package with obsolete tools cannot be published`
- Verified-by: `test:components/machine/src/machine_plugins/session_extensions.rs::descriptor_carries_active_extensions_and_session_switches`
- Verified-by: `test:components/machine/src/machine_plugins.rs::zed_uses_the_same_signed_plugin_generation_lifecycle`

### MODIFIED req-5r8c2c @ sha256:a304bf69a23f: Decoder compatibility before transfer (CR-6)

The signed Machine hello exposes separate generic Plugin and Agent Provider
contract inventories. Require both applicable predicates for install/upgrade;
a missing or incompatible inventory fails closed before package transfer.
Web selects the newest ready release accepted by both predicates.

Current decoder contracts, not legacy document snapshots:

| Layer | Supported contract |
| --- | --- |
| Plugin SDK | 1.26.0 |
| Manifest / package | 1 / 1 |
| Release | 1–8 (2: host, 3: workspace, 4: execution Agent, 5: session extension, 6: MCP server, 7: Machine browser, 8: ReviewExtension and WorkspaceExtension review support) |
| Generic host bundle / host spec | 1 / 1 |
| Authentication / Code payload | 1–2 / 1–2 |
| Telemetry payload | 1–2; protocol floors 8 / 9 respectively |
| Agent Provider | Provider contracts (req-6m3v9e) |

Unsupported future releases may be skipped without decoding their payload;
supported malformed releases are rejected. SDK version checks are prefilters,
not substitutes for structural, interface, platform and digest validation.
The Controller repeats applicable predicates immediately before transfer;
unsupported inventory returns a typed update-Machine explanation, not a raw
foreign decoder error. Retained historical exact-release readers keep their
compatible closed schemas. See req-4p2k7c and req-rr1c06.

Source: `components/plugin-sdk/src/lib.rs`, `src/plugin_catalog.rs`,
`components/wire/src/machine_protocol.rs`.

- Verified-by: `test:components/plugin-sdk/src/lib.rs::generic_machine_inventory_rejects_outer_release_and_host_schemas`
- Verified-by: `test:components/server/src/plugin_catalog_tests.rs::reader_ignores_uncommitted_and_future_packages_without_decoding_them`
- Verified-by: `test:web/src/providerSdk.test.ts::generic Plugin capabilities reject a newer outer release before install`

### MODIFIED req-6m3v9d @ sha256:99241549229e: Linked behavior and effect ownership (CR-5)

Closed typed state, messages, expressions, reducers and effects are checked
by SDK and host; mismatched types or unknown schema members fail closed.
There is no executable behavior escape hatch.

| Surface | Lifecycle effect |
| --- | --- |
| Setup | Service authentication/logout |
| Empty | Machine installation |
| Settings | Machine upgrade/uninstall |

The host blocks Machine lifecycle capabilities in the ordinary GUI
(including manual/legacy Machines), retaining the approved typed layout
and explanatory, copyable `/matrix:upgrade` handoff, not a mutation
control. Unpublished/Service-declared membership remains independently
fenced. Service authentication is not a Plugin lifecycle effect. An empty
manual Machine without a Provider session may bootstrap the first Provider
only through explicitly authorized Controller-host Operator CLI, with the
same exact-release admission and account boundaries. Documentation links are
lifecycle-neutral. New schema members require a versioned host implementation.

Source: `components/provider-sdk/src/lib.rs`,
`components/provider-ui/src/index.ts`.

- Verified-by: `test:web/src/providerSdk.test.ts::Provider SDK validates and executes linked typed logic`
- Verified-by: `test:web/src/providerSdk.test.ts::Provider SDK rejects assignment type drift before rendering`
- Verified-by: `test:components/provider-sdk/src/lib.rs::lifecycle_effects_cannot_escape_their_typed_ui_surface`
- Verified-by: `test:web/src/providerSdk.test.ts::Provider UI rejects v2 nodes in v1 and unknown future interfaces`
- Verified-by: `test:web/src/upgrades/providerRetirement.test.ts::missing-Catalog cards on manual, managed and legacy Machines have no lifecycle mutation controls`

### ADDED req-phr0gt: Exact scoped uninstall and bounded retention (CR-10)

Uninstall targets exactly one installed Plugin on one Machine, never all
Machines or an account's Service credentials. Preview records the exact
installation version/digest/contract and revision, the Actor, all affected
session IDs and the subset with active turns. A non-Agent Plugin has no
session impact. The preview expires in ten minutes, is single-use, and
confirmation rechecks the original actor, scope, installation and impact.
Active-turn cancellation requires separate explicit consent; automation or
declared membership must not infer it from a removal decision or drain lease.

Confirmation must expose the Machine, Plugin, affected idle/active counts,
what stops versus drains, retained data and the absolute purge deadline
(`purge_after_ms`, computed as preview time plus three days). Session history
is soft-deleted on completed Agent uninstall; Service auth, source projects
and user worktrees are untouched. A reinstall is not a restore. This applies
to admitted Operator confirmations, not a requirement to reintroduce a
mutation button into the read-only GUI (req-6m3v9d).

Source: `components/server-plugins/src/server/lifecycle.rs`,
`components/server-plugins/src/server/plugin_uninstall.rs`,
`src/local_operator/converge.rs`.

- Verified-by: `test:components/server-plugins/src/server/plugin_uninstall/tests.rs::foreign_or_incomplete_confirmation_does_not_consume_the_owner_preview`
- Verified-by: `test:components/server-runtime/src/server/provider_uninstall_tests.rs::only_an_in_flight_turn_requires_active_uninstall_confirmation`
- Verified-by: `test:web/src/providerManagementOwners.test.ts::uninstall confirmation requires a current unexpired plan and explicit active-session consent`
- Verified-by: `test:components/store/src/store/plugin_operations/tests.rs::sqlite_plugin_uninstall_transaction_contract`

### ADDED req-e3kjct: Durable intent is the lifecycle fence (CR-10)

Serialize install, uninstall and affected runtime admissions per
(Machine, Plugin). The Service owns a durable exact intent (including the
original live-worker set) and records Prepared before any worker or Machine
mutation. A preflight must prove that the admitted Machine step can execute;
current Operator and original connection authority are rechecked at every
effect boundary. The admitted coordinator survives observer loss; restart
recovers its unfinished slot as NeedsReconcile without replaying a mutation
or stopping other workers.

The transition from MachineUninstalled to Completed commits the exact
session soft-deletes and operation receipt atomically in the Service Store.
An uncertain commit may not be interpreted as half-success or trigger a
blind inverse. Only committed completion detaches the session rows and marks
the installation slot uninstalled. Reconciliation reads are not writes.

Source: `components/server-plugins/src/server/plugin_uninstall.rs`,
`components/store/src/store/plugin_operations.rs`.

- Verified-by: `test:components/server-plugins/src/server/plugin_uninstall/tests.rs::current_authority_is_required_at_each_durable_effect_boundary`
- Verified-by: `test:components/server-plugins/src/server/plugin_uninstall/tests.rs::observer_drop_does_not_cancel_admitted_execution`
- Verified-by: `test:components/server-plugins/src/server/plugin_uninstall/tests.rs::forced_task_interruption_recovers_the_persisted_remote_window`
- Verified-by: `test:components/store/src/store/plugin_operations/tests.rs::sqlite_reopen_preserves_every_interrupted_phase_without_replaying_it`
- Verified-by: `test:components/store/src/store/plugin_operations/tests.rs::concurrent_slot_claims_accept_one_intent`
- Verified-by: `check:test-postgres`

### ADDED req-d3j41r: Pre-effect interruption has one local resolution (CR-10)

`abort_before_effects` applies only to a NeedsAttention interruption proven
to originate from Prepared (Interrupted/StorageFailure, no recorded cause)
before any worker or Plugin mutation. A fresh
Operator confirmation binds the new actor, action, target, complete original
operation snapshot and bounded process-local permit. Compare and swap the
snapshot and commit the resolution receipt and Aborted state together; keep the
original intent, history and failure evidence. A repeated exact resolution
can observe the same receipt, not execute a new mutation.

The resolution does not touch sessions, workers or Machines, renew forward
authority, or clear later-phase or unrelated-slot fences. Expired,
changed, ambiguous or live-coordinator state refuses.

Source: `components/store/src/plugin_operation/resolution.rs`,
`components/store/src/store/plugin_operations.rs`,
`components/server-plugins/src/server/plugin_uninstall/resolution.rs`.

- Verified-by: `test:components/server-plugins/src/server/plugin_uninstall/resolution/tests.rs::previews_bind_new_actor_action_target_and_are_bounded_one_use`
- Verified-by: `test:components/server-plugins/src/server/plugin_uninstall/resolution/tests.rs::detached_resolution_closes_only_its_slot_and_replay_is_evidence_only`
- Verified-by: `test:components/server-plugins/src/server/plugin_uninstall/resolution/tests.rs::changed_or_expired_resolution_never_clears_a_fence`
- Verified-by: `test:components/store/src/store/plugin_operations/tests/resolution.rs::sqlite_no_effect_resolution_contract`
- Verified-by: `check:test-postgres`

### ADDED req-f6xp3d: Compensation requires a proven precondition (CR-10)

Only a correlated definitive Machine rejection or proof that the local
soft-delete did not commit can admit an otherwise authorized inverse. The
inverse must reverify/reactivate the retained exact signed generation and
restore the original live-worker set on the original connection. Never
compensate an unknown result, lost connection, expired/revoked approval or
a committed delete; never bypass journaled admission with legacy reactivation.
The current durable live executor explicitly refuses reactivation without
a separately verified recovery step. The injected-effects compensation
fixtures demonstrate the state machine, not production inverse support.
A reload enqueue is not restored native readiness. Restore failure or
unverified worker recovery stays NeedsAttention with both primary and
compensation evidence; only proven compensation releases its fence.

Source: `components/server-plugins/src/server/plugin_uninstall.rs`.

- Verified-by: `test:components/server-plugins/src/server/plugin_uninstall/tests.rs::ambiguous_or_unsent_remote_result_never_replays_or_reactivates`
- Verified-by: `test:components/server-plugins/src/server/plugin_uninstall/tests.rs::local_commit_failure_compensates_but_committed_delete_never_does`
- Verified-by: `test:components/server-plugins/src/server/plugin_uninstall/tests.rs::compensation_and_worker_reload_cannot_use_revoked_forward_approval`
- Verified-by: `test:components/server-plugins/src/server/plugin_uninstall/tests.rs::accepted_worker_reload_is_not_a_verified_restoration`

### ADDED req-pxxf22: Machine receipts bind the exact uninstall effect (CR-10)

Use the closed protocol-10-or-newer durable uninstall step and query, with
the complete Service intent digest, Machine identity and exact installation.
Read/query can inspect retained evidence without admitting a write.
An identical step returns its durable receipt without executing twice;
changing parameters, generation/revision or owner cannot reuse it.
A partial effect, death between effect and durable result, or missing final
receipt remains unknown. Require the appropriate writer/reader floor,
current authority and installation CAS; a read-only or older peer cannot
claim a new durable step. Unresolved evidence may not be evicted to make room.

The admitted removal clears only its Machine installation and materialized
runtime/auth state; it leaves Service login and retained signed generations
needed by leases/recovery. Refuse live named credential materializations,
unresolved login candidates and malformed account scope before mutation
rather than claim a cleanup the current lifecycle cannot prove.

Source: `components/machine/src/machine_plugins/operations.rs`,
`components/machine/src/machine_plugins/uninstall.rs`,
`components/server-plugins/src/server/plugin_uninstall.rs`.

- Verified-by: `test:components/machine/src/machine_plugins/operations/tests.rs::durable_duplicate_and_reopen_never_repeat_the_effect`
- Verified-by: `test:components/machine/src/machine_plugins/operations/tests.rs::changed_parameters_cannot_reuse_a_receipt_or_change_its_target`
- Verified-by: `test:components/machine/src/machine_plugins/operations/tests.rs::interrupted_effect_reopens_fenced_and_unknown_without_replay`
- Verified-by: `test:components/machine/src/machine_plugins/operations/tests.rs::receipt_flush_failure_never_claims_applied`
- Verified-by: `test:components/machine/src/machine_plugins/operations/tests.rs::same_release_reinstall_rejects_stale_preview_and_retains_exact_receipt`
- Verified-by: `test:components/machine/src/machine_plugins.rs::signed_provider_installs_exact_runtime_and_uninstalls_as_one_unit`

### ADDED req-abhkgn: Exact verified removal can settle a zero-session interruption (CR-10)

Explicit offline host maintenance is a separate bounded, journal-owner-locked
operation. It may finish recorded failed cleanup for the matching removal
state only, preserving the original receipt. A present active link may be
rolled forward only when it is the exact pending removal and original
installation, never a reinstalled/different release. It is not permission to
repeat an unknown forward uninstall or erase credentials.

Controller resolution `complete_verified_removal` is limited to a
zero-session Uninstalling interruption (NeedsAttention from that phase,
UnknownMachineOutcome/Interrupted/StorageFailure, no cause, exact installation
revision) and the exact Applied durable Machine receipt plus matching current tombstone, under fresh Operator authorization
and connection/snapshot CAS. Record its own resolution audit atomically.
Current absence alone, same-release ABA, legacy ACK, expiry, or changed
enrollment is not proof; no expired command is replayed.

Source: `components/machine/src/machine_plugins/operations/maintenance.rs`,
`components/server-plugins/src/server/plugin_uninstall/reconcile.rs`,
`components/store/src/plugin_operation/resolution.rs`.

- Verified-by: `test:components/machine/src/machine_plugins/operations/maintenance/tests.rs::explicit_offline_recovery_preserves_failure_and_finishes_both_journals`
- Verified-by: `test:components/machine/src/machine_plugins/operations/maintenance/tests.rs::offline_completion_rolls_a_present_active_link_forward`
- Verified-by: `test:components/machine/src/machine_plugins/operations/maintenance/tests.rs::offline_completion_refuses_a_different_active_generation`
- Verified-by: `test:components/store/src/plugin_operation/resolution.rs::complete_removal_requires_exact_applied_tombstone_and_no_sessions`
- Verified-by: `test:components/machine/src/machine_plugins/operations/tests/recovery.rs::recovery_reads_exact_tombstone_after_reader_reopen_and_rejects_same_release_aba`

### MODIFIED req-6d2x7f @ sha256:d80a0b55bbda: Retention never deletes early

Retention is the owner's `trash.retention_days`: 1–365, default 30. A missing
or malformed value uses the default. A deadline is
`trashed_at + retention`.

- The sweep starts 2 minutes after boot so Machines can confirm stops, then
  runs every 60 s.
- An owner whose preference read fails is skipped, never swept with the
  default.
- Soft-deleted rows are hard-purged after 3 days (`PURGE_RETENTION_DAYS`),
  unless an explicit recorded absolute purge deadline governs the row
  (e.g. Plugin uninstall); never earlier than that deadline.
  Soft deletion itself never queues native purge work.
- Hard purge cascades event rows; content-addressed event artifacts are
  reclaimed only after a reference scan of retained events and the
  race-avoidance age interval. Shared references survive.

- Verified-by: `test:components/store/src/store/native_conversation_purges/tests.rs::h1_soft_delete_retains_conversation_until_hard_purge_and_uninstall_completes`
- Verified-by: `test:components/store/src/store/plugin_operations/tests.rs::sqlite_plugin_uninstall_transaction_contract`
- Verified-by: `test:components/store/src/store/storage_contract_tests.rs::sqlite_purge_prunes_only_unreferenced_aged_artifacts`

### ADDED req-yc7gms: Minimum Provider-platform acceptance is outcome-based

Release acceptance requires automated, isolated evidence at the exact clean
revision, with both Store backends where applicable:

| Obligation | Owning evidence/contract |
| --- | --- |
| Each Plugin builds independently from clean source, pins complete SDK and component closure; malformed, over-capable, unsigned, wrong-platform and incompatible packages never activate | `plugin-isolation-check`, `provider-build-check`, `plugin-check`, req-5r8c2a, req-5r8c2b, req-5r8c2c, req-6m3v9d, req-6m3v9e |
| Independent install, upgrade, rollback, uninstall with exact retained session generations; slot races, corrupt retained bytes, definite failure and unknown outcome behave as specified | req-5r8c2e, req-e10001, req-e3kjct, req-d3j41r, req-f6xp3d, req-pxxf22 |
| Permitted portable authentication converges to every eligible enrolled Machine (including reconnect/new enrollment); concurrent refresh uses one authoritative generation, logout blocks new work and distributes wipe or pending revocation | req-a8k2pf, req-a8k2pm, req-a8k3sn, req-tz2gen |
| Uninstall removes only the admitted impact and hard purge honors deadlines, event cascades and shared attachment references | req-phr0gt, req-6d2x7f |

Use exact artifact/reader-floor conformance before enabling changed lifecycle
formats. Source tests, synthetic credentials, current inventory or a successful
build alone are not a production or real-account acceptance receipt. A native
credential path must be accepted against its own supported runtime (not
forced through the portable test).

- Verified-by: `manual:Run just plugin-isolation-check for each affected Provider from clean source (parameterized recipe).`
- Verified-by: `check:provider-build-check`
- Verified-by: `check:plugin-check`
- Verified-by: `check:test-postgres`
- Verified-by: `test:components/store/src/provider_service.rs::runtime_refresh_is_a_single_service_generation_cas`
- Verified-by: `test:components/store/src/store/storage_contract_tests.rs::sqlite_purge_prunes_only_unreferenced_aged_artifacts`

### ADDED req-cf7f0c: Rollout order and verification preserve independent lifetimes

Build, sign, publish and check Catalog coverage of affected Plugin releases
before activating a Controller that requires them. In a combined Controller/Web
rollout, verify Controller first, then the compatible Web bundle. Machine
host, retained worker pin and accepted component maintenance remain separate
authorizations. On full-stack rollout, re-evaluate previously SDK/admission-
blocked Machines after their host upgrades, then consider trailing sessions
through idle-safe reload; never force active workers to drain for Web or
Controller activation.

Build/deploy only the exact clean source that passed its complete gate; after
merging a new default branch, repeat the gate. Verify release receipt,
`/healthz`, source version, Web shell/lazy assets/cache and Machine presence
as applicable. A service-worker cached old bundle or reconnect is not proof
the new UI is loaded. Publication and activation are separate evidence.

Source: `src/cowboy_skills_catalog/upgrade/SKILL.md`,
`docs/upgrades/core-and-machine-rollouts.md`, `flake.nix`.

- Verified-by: `check:provider-release-coverage`
- Verified-by: `check:check-compact`
- Verified-by: `manual:Verify exact immutable release and component-specific activation receipts; no production action is part of this draft.`

### ADDED req-51wfre: One convergence planner owns Plugin drift verdicts

CLI convergence, MCP `diagnostics.upgrade_overview` and Web must agree on
Machine membership and exact-release drift. A single planner selects the
newest ready platform-compatible release, never downgrades, handles
declared-only vs keep/uninstall membership and preserves leases. Overview
adds live admission/SDK/fence evidence and exhaustively projects the
planner's install/upgrade/remove/skip decisions into typed status;
a same-version different digest is an integrity warning, never an upgrade
or a new effect identity.

Source: `src/machine_convergence/plugin_plan.rs`,
`src/local_operator/converge.rs`, `src/upgrade_overview.rs`.

- Verified-by: `test:src/upgrade_overview.rs::parity_current`
- Verified-by: `test:src/upgrade_overview.rs::parity_missing_desired`
- Verified-by: `test:src/upgrade_overview.rs::parity_extra_undesired`
- Verified-by: `test:src/upgrade_overview.rs::parity_ahead_of_catalog`
- Verified-by: `test:src/upgrade_overview.rs::parity_draining_leases`
- Verified-by: `test:src/upgrade_overview.rs::parity_sdk_incompatible`
- Verified-by: `test:src/upgrade_overview.rs::parity_digest_mismatch_is_not_an_upgrade`

### ADDED req-9qmpw8: Upgrades overview is bounded read-only evidence

Trailing sessions come from the Hub's authoritative Provider update offers
(not client version comparison), exclude managed children, and filter by
caller visibility before rows or counts. Operation attention includes
unresolved journals and reconciliation fences even when recent history is
omitted. AuthenticationPending is informational, not a failed install.
Bound history and projections; initiator is only caller-relative
(self/other product/admin/host operator), never a raw actor identity.

The GUI reads these verdicts and exposes scoped copyable upgrade/recovery
handoffs, not mutation controls or fresh operation identities for uncertain
work. Host-only component reconcile/update and bootstrap remain on the
explicitly delegated local Operator surface; sign-in remains independent.

Source: `src/upgrade_overview.rs`, `web/src/upgrades/`,
`src/local_operator.rs`.

- Verified-by: `test:src/upgrade_overview.rs::provider_update_offer_privacy_uses_hub_authority_not_versions`
- Verified-by: `test:src/upgrade_overview.rs::private_evidence_actor_is_only_caller_relative_in_both_projections`
- Verified-by: `test:src/upgrade_overview.rs::full_filters_and_fence_absent_from_inventory`
- Verified-by: `test:web/src/upgrades/upgradesViews.test.ts::all four read-only views expose no mutation controls and include contextual handoffs`
- Verified-by: `test:web/src/upgrades/upgradesModel.test.ts::fresh unresolved evidence wins over cached history and auth pending is terminal informational`

### ADDED req-wnx0qs: Stable account identity is independent of placement

Account IDs are opaque, stable, owner-scoped DB identities, not emails,
display labels, tiers, credential generations or Machines. Creation resolves
an explicit account or applicable documented default once; changing a default
only changes future creation. Persist the account independently of runtime
and workspace placement. Readiness is checked for the selected pair, with
actionable sign-in/refusal on that Machine; no fallback to another account
or Machine on failure. Reopen, reload, fork/child derivation and recovery
must preserve the admitted identity where reusing native context, not switch
the subscription. An invalid historical identity is quarantined, not coerced
to the default. Keep the legacy reserved default only where req-a8k2pa allows
it; no account ID rekey.

Source: `components/store/src/store/provider_accounts.rs`,
`components/server-accounts/src/server/provider_accounts/registration.rs`,
`components/server-accounts/src/server/provider_accounts.rs`.

- Verified-by: `test:components/store/src/store/provider_accounts.rs::account_metadata_is_closed_and_contains_no_credentials_or_machine_placement`
- Verified-by: `test:components/store/src/store/provider_accounts.rs::sqlite_accounts_are_atomic_owner_scoped_and_persistent`
- Verified-by: `test:components/store/src/store/provider_accounts.rs::invalid_session_account_is_quarantined_without_default_fallback`
- Verified-by: `test:components/server-accounts/src/server/provider_accounts/login/tests.rs::one_subscription_can_login_independently_on_two_machines`
- Verified-by: `test:components/machine/src/machine_plugins.rs::a_portable_named_account_launches_from_its_own_delivered_replica`
- Verified-by: `test:components/server-runtime/src/server/machine_provider_tests.rs::session_scheduling_requires_the_exact_ready_service_auth_generation`
- Verified-by: `test:components/server-runtime/src/server/machine_provider_tests.rs::native_scheduling_uses_its_own_exact_generation_and_identity`

### ADDED req-9e1sep: Credential scope and trust are not execution placement

For each admitted credential path keep independent writable state,
authentication generations, delivery and revocation. Native-only Claude
credentials remain Machine-local; even encrypted Controller vault storage
does not permit them. Permitted portable scopes use the Service's protected
per-account vault, sealed recipient-bound copies and generation CAS.
Provider sharing is possible only for an explicitly supported portable scope,
never across distinct accounts. Rotation/refresh/log-out of one account may
not substitute or overwrite another account's state.

Where an upstream grant is rotating or Machine-bound, do not clone an
independent writable refresh lineage or redistribute a grant beyond its
permitted recipient. Verify signed identity, exact grant/generation and current
admission before commit and delivery; a historical receipt is not live
authority. CAS after renewal is not proof of safe upstream concurrency.
Real-runtime validation of the native grant/refresh contract is required
before widening admission. The supported-path isolation does not claim
protection from the trusted Controller, Machine supervisor or host root;
directory separation by itself is not hostile-process isolation.

Source: `components/store/src/provider_service.rs`,
`components/machine/src/machine_plugins.rs`,
`components/server-accounts/src/server/provider_accounts/registration.rs`.

- Verified-by: `test:components/store/src/provider_service.rs::named_claude_credentials_cannot_enter_the_portable_vault`
- Verified-by: `test:components/store/src/provider_service.rs::account_vaults_have_independent_credentials_generations_and_owners`
- Verified-by: `test:components/store/src/provider_service.rs::runtime_refresh_is_a_single_service_generation_cas`
- Verified-by: `test:components/store/src/provider_service.rs::refresh_grant_lookup_never_creates_or_crosses_authorization`
- Verified-by: `test:components/machine/src/machine_plugins.rs::account_replicas_cannot_be_relabelled_or_overwrite_each_other`
- Verified-by: `test:components/machine/src/machine_plugins.rs::account_projection_rejects_directory_aliases`

### ADDED req-68fdks: Named login admission and cleanup require distinct receipts

A native login reserves its owner/account, exact signed release/method and
chosen Machine/enrollment, operation and generation before dispatch.
Only its initial claimant may send; retries observe the original operation.
Fresh identity evidence is verified against the signed contract in the
scoped native home, not metadata labels or cached usage. A late/stale identity
binding cannot make a cancelled, disabled, re-enrolled or superseded login
ready. Candidate completion, verified native leader/tree termination,
credential commit, and replica materialization are separate observations.

Cancellation fences further input before cleanup and retains the original
request until correlated evidence arrives. A missing or failed cleanup is
not success, and a new request cannot reuse an unresolved exclusive native
home. Signed-out/disabled state is not proof of process exit. Temporary homes
and file reads stay scope-bound; credentials and native challenge secrets do
not enter durable operation metadata, shared diagnostics or ordinary responses.

Source: `components/server-accounts/src/server/provider_accounts/login/`,
`components/store/src/store/provider_accounts/logins/`,
`components/machine/src/machine_plugins.rs`.

- Verified-by: `test:components/server-accounts/src/server/provider_accounts/login/tests.rs::http_login_operations_are_stable_and_separate_from_mcp`
- Verified-by: `test:components/server-accounts/src/server/provider_accounts/login/tests.rs::reserved_login_id_cannot_resume_a_different_request`
- Verified-by: `test:components/server-accounts/src/server/provider_accounts/login/tests.rs::binding_preparation_requires_exact_typed_current_connection_receipt`
- Verified-by: `test:components/server-accounts/src/server/provider_accounts/login/tests.rs::correlated_cancel_ignores_login_ack_and_preserves_refused_request_for_retry`
- Verified-by: `test:components/machine/src/machine_plugins.rs::login_candidate_cleanup_stays_within_the_selected_account`

### ADDED req-hem4x7: Account selection and sign-in UI preserve exact operation identity

Desktop/mobile account selection is independent of workspace and runtime
Machine. Explicit disabled/unavailable selections and registry failure
refuse rather than silently use a different default; creation returns the
immutable binding. Only the server resolves defaults. Login UI keeps
only scoped attempt metadata in tab storage, never authorization input.
A 202 code acknowledgement is admission, not completed sign-in.
Persist the submission marker before transport; after a lost reply or
remount inspect the original operation, not send the code again.
Definite pre-send rejection may clear only that marker for an explicit
retry; cancellation remains fenced. Challenge/account/request changes
retire stale input and replies, same challenge polls retain input.
Completion, cancellation and native cleanup are separate states; exact
verified completion alone offers Done. Do not automatically launch a login
on another Machine.

Source: `web/src/subscriptionLoginController.ts`,
`components/server-accounts/src/server/provider_accounts/login/`.

- Verified-by: `test:web/src/subscriptionLogin.test.ts::lost sign-in reply and panel remount retain the exact operation without automatically dispatching`
- Verified-by: `test:web/src/subscriptionLogin.test.ts::an empty accepted code reply reconciles the original login without declaring completion`
- Verified-by: `test:web/src/subscriptionLogin.test.ts::definite code rejection preserves the original login and permits an explicit retry`
- Verified-by: `test:web/src/subscriptionLogin.test.ts::a code submission survives a lost reply and reload without ever posting the code twice`
- Verified-by: `test:web/src/subscriptionLogin.test.ts::login readiness and cleanup completion reject mismatched or incomplete evidence`

### ADDED req-b826me: Account revocation is an immutable evidence-led operation

An explicit confirmed account revocation is separate from metadata edits.
The DB transaction disables admission, marks revoking, removes defaults,
fences reserved logins and captures the immutable scoped worklist (including
offline/deleted references) before working on the targets. Repeated requests
read that operation; neither restart nor an Enable edit replaces its intent.
Current scope/enrollment and exact generation are rechecked for every effect.
Retain unresolved work (including unknown stop, cleanup, wipe and native
logout outcomes); only complete evidence advances the operation to revoked.
History and worktrees are not removed. A successful enqueue, leader exit,
empty inventory or local wipe alone is not proof of all effects.

Source: `components/store/src/store/provider_accounts.rs`,
`components/server-accounts/src/server/provider_accounts/revocation/`.

- Verified-by: `test:components/store/src/store/provider_accounts.rs::sqlite_revocation_fence_survives_restart`
- Verified-by: `check:test-postgres`
- Verified-by: `test:components/server-accounts/src/server/provider_accounts/revocation/native/tests.rs::native_logout_reconciles_typed_results_and_recovers_without_redispatch`
- Verified-by: `test:components/server-accounts/src/server/provider_accounts/revocation/sandbox/tests.rs::a_revoked_named_only_account_completes_only_after_its_sandbox_is_removed`

### ADDED req-z3w7sn: Owner-operated browser transit is not credential custody

Owner-operated Machine browsers are explicitly enabled, scope-bound separate
capabilities. Only authenticated owners interact with their chosen browser;
the Controller forwards the authorized interactive display/input, does not
extract or persist authorization secrets, and does not turn native-only
credentials into portable ones. A browser profile is Machine-local state
with independently fenced reset/revocation. No implicit shared state between
accounts; deliberately configured owner browser shares are separate identities
with at most one member of a given account family, each member's own enable
and current identity checked. Revoking one member is not authority to remove a
shared browser belonging to another valid member.

Source: `components/server-accounts/src/server/provider_accounts/browser.rs`,
`components/server-accounts/src/server/provider_accounts/browser/viewer.rs`,
`components/server-accounts/src/server/provider_accounts/browser/shares.rs`,
`docs/machine-browser.md`.

- Verified-by: `test:components/server-accounts/src/server/provider_accounts/browser.rs::every_card_and_named_account_has_its_own_instance_on_a_machine`
- Verified-by: `test:components/server-accounts/src/server/provider_accounts/browser/viewer.rs::the_viewer_attaches_only_to_the_running_named_instance`
- Verified-by: `test:components/server-accounts/src/server/provider_accounts/browser/shares_tests.rs::resolution_blocks_a_share_that_would_mix_one_family`
- Verified-by: `test:components/server-accounts/src/server/provider_accounts/browser/shares_tests.rs::a_member_opens_the_share_only_with_its_own_browser_enabled`
- Verified-by: `test:components/server-accounts/src/server/provider_accounts/browser/shares_tests.rs::only_deleting_a_share_revokes_its_browser`

### ADDED req-tz2gen: Named-account release acceptance is scope- and native-contract-specific

Before enabling or widening a credential/runtime path, run isolated
negative tests with synthetic credentials for cross-account read/write,
relabelled envelopes, concurrent login/refresh/cancel/logout, stale receipts,
revoked accounts, restart and worker recovery, including old peers.
Verify both Store backends and the exact native runtime/Provider contract:
matching real identity in a clean home, appropriate grant ownership and
refresh/renewal behavior, two independent account identities, selected
Machine readiness, and proof-based worker/grant/native cleanup. Synthetic
fixtures alone cannot prove real-provider licensing, refresh lineage
independence or completed deployment acceptance. Provider terms and the
owner's acceptance must be assessed at the particular runtime boundary; do
not widen admission from the historical prototype or an SDK/protocol bump.

Source: `components/store/src/provider_service.rs`,
`components/store/src/store/provider_accounts.rs`,
`components/server-accounts/src/server/provider_accounts/login/tests.rs`,
`components/server-accounts/src/server/provider_accounts/revocation/`.

- Verified-by: `test:components/store/src/provider_service.rs::corrupt_named_vault_does_not_disable_default_authentication`
- Verified-by: `test:components/store/src/store/provider_accounts.rs::identity_binding_rejects_duplicates_disabled_accounts_and_wrong_providers`
- Verified-by: `check:test-postgres`
- Verified-by: `test:components/server-auth/src/server/provider_auth_sync/tests.rs::account_identity_is_bound_and_not_coalesced_with_the_default`
- Verified-by: `manual:Record exact-native, owner-authorized account acceptance for the affected path separately; never infer it from synthetic tests.`

### ADDED req-zvd62w: Antigravity has a narrow named-account custody contract

The owner chose personal consumer subscriptions only, via the official pinned
native binary, not a Google-supported integration claim. No account sharing,
automatic quota-driven switching, credential impersonation or alternative
account fallback. The 2026-12-05 owner decision is current: Antigravity
is named-only, permitted admitted portable credentials are held in the
account vault and delivered by scope/generation; an existing verified
native profile may be explicitly promoted to portable custody with a higher
generation floor without replacing the original native session identity.
This exception does not change Claude's native-only custody.
Credential renewal uses the applicable signed contract; quota-only reads
are not renewal. The pinned executable must not auto-update.

Source: `plugins/antigravity/provider.json`,
`components/server-accounts/src/server/provider_accounts/registration.rs`,
`components/server-accounts/src/server/provider_accounts/portable/`,
`components/provider-runtime/packages/antigravity-acp/`.

- Verified-by: `test:components/server-accounts/src/server/provider_accounts/login/tests.rs::claude_sign_ins_stay_native_and_others_land_in_the_account_vault`
- Verified-by: `test:components/server-accounts/src/server/provider_accounts.rs::native_evidence_must_match_the_signed_recipe`
- Verified-by: `test:components/server-accounts/src/server/provider_accounts/registration.rs::a_fork_keeps_only_a_service_refresh_generation`
- Verified-by: `check:provider-antigravity-check`

### ADDED req-9d9b13: Antigravity work remains owner-scoped and bounded by admission

Ordinary session turns include owner prompts, admitted peer/call notices and
owner-scheduled drafts. Do not offer the Provider to unattended automation
or automatic continuation loops. Default Tools targets do not silently select
it; explicit owner Tools opt-in for allowed read-only managed calls still
requires the current eligible account and preset. Match the existing structured
review contract, preserve same-model exclusion and read-only managed scope;
do not treat a native or remote tool as an authorization outside that scope.
Suspension/rate-limit/kill-switch behavior follows req-a8k4mf, req-a8k4mg, req-a8k4mh and never
rotates accounts to continue work. No arbitrary historical artificial cap or
pre-December "only human direct prompt" rule is reintroduced.

The recorded idle-renewal policy (default 60 minutes, configurable)
renews on owner prompts, admitted owner-scheduled drafts and tracked
completion notices after expiry; no unattended renewal requests. Bounded
active-wait cache observation is separately opt-in and needs demonstrated
non-polluting delivery, cadence and net-positive cost evidence. Ordinary
turns may admit native-scoped subagents in the supported proxy lane,
one level deep, with lifecycle bounded by their owning turn and real
resource budget; no artificial concurrency cap, no unmanaged child
escaping that scope. These are admission rules, not a rollout claim.

Source: `components/server-runtime/src/server/agent_tools.rs`,
`components/server-runtime/src/server/managed_calls/selection.rs`,
`components/wire/src/automations/spec.rs`.

- Verified-by: `test:components/server-runtime/src/server/agent_tools.rs::antigravity_serves_explicit_fresh_read_only_rounds`
- Verified-by: `test:components/server-runtime/src/server/agent_tools.rs::antigravity_sessions_may_opt_antigravity_into_auto_while_defaulting_off`
- Verified-by: `test:components/server-runtime/src/server/managed_calls/selection.rs::antigravity_reviews_admit_gemini_neon_hydrogen_and_opus_with_same_model_exclusion`
- Verified-by: `test:components/store/src/account_controls_tests.rs::a_rate_limit_parks_until_it_ends_then_the_next_dispatch_resumes`
- Verified-by: `test:src/core/core_tests.rs::antigravity_drafts_are_scheduled_and_notices_queue_like_any_session`
- Verified-by: `test:components/wire/src/automations/spec.rs::closed_matrix_rejects_antigravity_and_mismatched_combinations`
- Verified-by: `test:components/server-runtime/src/server/session_context/rollover.rs::rollover_allows_owner_prompts_verified_owner_drafts_and_completion_notices_only`
- Verified-by: `test:components/provider-runtime/packages/antigravity-acp/subagents.test.mjs::the facade offers unified 5 subagent tools to ordinary sessions only`

## Post-integration doc disposition

Only after the approved deltas and the other packages' referenced IDs are
integrated:

- `docs/requirements.md`: retain path, existing metadata/frontmatter (if
  present), INDEX entries and title. Keep every old named heading/fragment
  (including `#authority`, `#lazy-session-residency`,
  `#ovh-remote-deployment-invariants`, `#reboot-convergence`,
  `#state-ownership`, `#product-requirements`,
  `#named-provider-accounts-isolation-acceptance`,
  `#antigravity-consumer-subscription-boundary`, `#minimum-acceptance-suite`,
  `#implemented-migration-boundary` and all CR-0…CR-13 headings/explicit
  `cr-13` anchor). Replace prose with the CR/named-section pointer table
  linking exact canonical requirement headings; keep history via a permalink
  to the reviewed Git revision, not another normative copy. Preserve
  compatibility for all existing incoming links, including source comments
  and external anchors. Rewrite direct normative references where useful
  (`AGENTS.md`, architecture, `docs/agent-api.md`,
  `docs/automations.md`, `docs/machine-browser.md`, upgrade runbooks).
  Do not turn retained line-number references into false present-tense
  evidence; use exact spec anchor or historical permalink.
- Retire `docs/design/matrix-upgrade-skill-and-gui-plan.md` after checking
  the shared planner, privacy and GUI requirements above. Remove its INDEX
  entry and redirect operational links to `docs/upgrades/README.md` or the
  corresponding Living Spec. Historical implementation/review records link
  the exact old blob. Keep the actual versioned runbooks, receipt records
  and core/Machine rollout procedures unchanged.
- Keep `docs/plugin-packages.md`, `docs/plugin-components.md`,
  `docs/plugin-operation-journal.md`, `docs/plugin-no-effect-resolution.md`,
  `docs/machine-plugin-operation-receipts.md`, `docs/plugin-recovery-assessment.md`,
  `docs/machine-browser.md`, `docs/upgrades/` and account operational records
  as detailed implementation/recovery/acceptance explanations; their
  normative summary links the new requirements. No live operation is
  authorized by retiring a document.

At the audited revision, the upgrade plan’s only other tracked basename
consumer is `docs/INDEX.md`; remove that entry and retain the runbook route.
For the requirements stub, update active source references (e.g.
`components/wire/src/automations/spec.rs`,
`components/server-runtime/src/server/doc_translation/codex_transport.rs`,
`models/cache-and-telemetry.json`) to their owning Living Specs or pinned
historical line references, without changing executable policy. Re-scan
before integration; the stable stub protects other legacy/external links.

### Deliberately not promoted

- Old SDK/protocol numbers, universal Service-only login, blanket named-account
  admission prohibition, blanket prohibition of all browser profile sharing,
  or a claim that a new tab alone provides profile isolation: contradicted by
  current code and existing Living Specs. Preserve surviving exact admission
  floors, not fixed historical rollout stages.
- The 2026-11 Antigravity Machine-local-only rule and earlier human-only turns,
  artificial concurrency caps and blanket free-tier soak gate: superseded by
  recorded 2026-11-28, 12-05 and 12-09 owner decisions. A vendor permission or
  suspension-rate guarantee is not a requirement that Matrix can assert.
- Legacy UI uninstall modal as an ordinary available action, automatic
  restoration after an unconfirmed reload, generic ACK as a receipt, and
  erase-all-account cleanup: unsafe/stale; current code blocks or fences them.
- Historical reference issue URLs, exact rollout revisions, operational
  secrets/paths and release chronology belong in source runbooks/evidence,
  not Living Specs. Neither isolated fixtures nor an existing document
  authorize a real-account canary or a release activation.

## Verification (on integration, not an approval or deployment)

After approval/checkpoint and before close, verify every named requirement
anchor against the current source (`vasco spec check-anchors` with each
new/changed anchor; a missing `test:` anchor blocks the gate). Check actual
target allocation, every old CR/section fragment and all incoming links
(`git grep`/ `vasco doc refs`), and ensure no target exceeds 300 lines or
25 requirements. Run in the pinned shell:

- `just docs-index-check`
- `vasco spec check` (zero errors)
- `just site-check`
- `just test-web`
- `just check-compact` (includes the release, Store and structure gates)

For installation/credential contracts, use the isolated conformance and
reader-floor suites documented by `docs/upgrades/plugin-publication.md`;
do not run real login or live activation for the documentation change.
Verify the exact integrated revision after fetching main again; close only
with the approved digest and record its `Vasco-Closed:` trailer. The current
draft does not change canonical files, activate policy or close anything.
