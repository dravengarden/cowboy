# Plugin-extensible reviewable resources and cross-session delegation review

## Context

Matrix already ships session-scoped document review (`docs.present`, Controller-owned `_cowboy.doc_card`, `DesktopDocReview` with bilingual reading, annotations, diff, and digest-bound approval). Real multi-repository delegation exposed two coupled architectural defects:

1. **Cross-session delegation review dead-end.** A Planner session (for example, in `columbus`) delegates work to an Executor session in another repository (for example, `storybook-canvas`). When the Executor drafts a spec or plan requiring human approval and stops with `STATUS: needs_context`:
   - `docs.present` only reads the caller's own worktree (`observe_session(..., &meta.id)` in `pinned_docs/workspace.rs`), so the Planner cannot present the Executor's file.
   - `EXECUTOR_CONTRACT_V3` (`delegate.rs:15`) forbids Executors from starting approval flows or asking the human, which agents also read as forbidding `docs.present`, and does not explicitly authorize executing a planner-relayed approval.
   - `writableSession` (`web/src/desktop/tiling/stageModel.ts:31`) is a general composer/session-write predicate (12 callers across toolbar, stage, prompt buffer, and Agents group) that blocks only `managedChildParent(session) !== null` (`execution_binding`), not `sessions.delegate` children. Meanwhile, both `useReviewTarget.ts` and the second approval path (`web/src/pinnedDocs/usePinnedReviewActions.ts:79` → `web/src/pinnedDocs/approval.ts:27-34`) write directly to `doc.session_id`, bypassing the Planner and breaking delegation watches.
   - `approvalPrompt()` (`web/src/desktop/docReview/reviewSnapshot.ts:142`) always generates a local command (`Run vasco spec approve ...`), which fails or executes in the wrong repository if sent to the Planner.
   - Consequently, Planners fall back to `cat`ing child worktrees via shell and pasting prose summaries plus raw `sha256:...` digests into chat for blind approval.

2. **Vasco hardcoding violates Matrix's core plugin boundary.** Core and Web currently hardcode Vasco-specific rules across ~18 non-test Web files (including `reviewSnapshot.ts`, `specArtifactModel.ts`, `SpecMetadataCard.tsx`, `usePinnedDocSwitcher.ts`, `specReviewApi.ts`, `pinnedDocsApi.ts`) and Controller modules (`pinned_docs/source.rs`, `pinned_docs/detail.rs`, `spec_review/vasco.rs`, `server-code/code_context.rs`, `agent_api.rs`). This contradicts Matrix's plugin architecture (`docs/workspace-extensions.md`: *"The shell never dispatches on `github` or any other Plugin ID"*; CR-0/CR-1 in `docs/requirements.md`):
   - Users are not required to install Vasco; Matrix must provide full document review and cross-session approval for ordinary Markdown, plans, and future plugins without Vasco noise.
   - Future reviewable references will be arbitrary URLs or paths owned by other installed Plugins (for example, `plugins/github` PR/Issue URLs, future `plugins/construct` preview URLs, Linear/RFC/ADR tools). Hardcoding recognizers or approval commands per tool inside Core or Web does not scale.

## Options & Trade-offs

1. **Add `source_session_id` to `session_pinned_docs` and keep Vasco special-cased in Core/Web.**
   - *Rejected.* Duplicating pins under the Planner splits `doc_id`-keyed annotations (`req-7h3m2r`), creates silent wrong-file reads if `source_session_id IS NULL` is reused on purge, pollutes Planner `active_spec_id` (`req-7h3m2n`), risks turning `docs.read` into a lateral cross-session read channel across isolated providers (`codex-deepseek`/`claude-deepseek`), and entrenches Vasco hardcoding in Core and Web.

2. **Wait for a single Machine + Worker + Plugin SDK release (`plugins/vasco` + Schema 8) before fixing delegation review.**
   - *Rejected.* Couples a Controller+Web architectural defect to a heavy Machine maintenance boundary (`adr-4p2k7j`) and leaves multi-repo delegation review broken until the full Plugin SDK milestone ships.

3. **Core-owned generic reviewable-resource protocol + single-owner delegation projection/routing + incremental plugin extraction (Chosen).**
   - Matrix Core owns the tool-agnostic contracts: generic `ResourceRef` resolution, declarative recognizer registration, unified `ReviewProjection` / `Verification` / `ApprovalAction`, single-owner pins, authoritative delegation approval routing, and generic relay prompts.
   - Web and Core shells move progressively to zero Plugin-ID dispatch: M1 removes tool-specific path regexes and CLI approval prompt construction from Web while placing Vasco behind an internal gated Controller driver; M2 validates multi-plugin generality with `plugins/github` (workspace payload schema 3); M3 extracts `plugins/vasco` as an installable/uninstallable Plugin and adds generic Controller `approval_grant` relay.

## Decision & Invariants

### Core architectural principle

Matrix Core MUST NOT care about or hardcode any specific review/spec/SCM plugin's domain semantics. Core exposes bounded, typed extension points; Plugins provide domain-specific recognition, verification/drivers, directive templates, and optional session tools. When a Plugin is not installed or inactive for a Machine/workspace, its recognizers, evaluation paths, UI affordances, and agent guidance are absent.

*(Staged fulfillment: M1 establishes the generic Core/Web contract and removes tool-specific regex/CLI synthesis from Web while keeping Vasco behind a gated internal Controller driver; full Core removal of Vasco completes in M3 when `plugins/vasco` becomes an installable Plugin.)*

### Layer 1: Unified `ResourceRef` and declarative recognizers

- **Core built-in references (always active, zero plugins):** `pinned_doc` (`doc-<8>`), `workspace_file` (normalized workspace-relative text/Markdown path), `session_message`, and `draft_ref`.
- **Plugin-declared references (`plugin_resource`):** A signed, data-only Plugin contract declares bounded, ReDoS-safe structured matchers (no arbitrary regex, JavaScript, HTML, CSS, or shell):
  - URI matchers (`scheme` + bounded `host` / path segment templates, e.g. `https://{host}/{owner}/{repo}/pull/{number}`, `construct://review/{id}`);
  - Workspace path matchers (normalized relative path segment templates, e.g. `specs/changes/chg-{id}-{slug}/spec.md`) with an optional companion verification-token pattern (e.g. `sha256:{64hex}`).
  - **Hard bounds:** at most 16 matchers per Plugin, at most 12 path/URI segments per matcher, `{var}` placeholders restricted to closed character classes (`alnum_dash`, `hex64`, `uint`, `slug`) with max length 128, and a per-message client scan cap of 64 KiB.
- **Precedence, conflict handling, and resolution scope:**
  - Only active installed Plugins for the relevant Machine/Controller contribute matchers.
  - **Precedence:** Specific active Plugin matchers take precedence over Core's generic `workspace_file` fallback (for example, Vasco's `specs/changes/chg-{id}-{slug}/spec.md` cleanly upgrades a workspace path without colliding with Core). Overlapping matchers between two distinct **Plugins** fail closed to an explicit disambiguation picker; a Plugin never silently hijacks another Plugin's reference.
  - **Transcript resolution scope:** Bare workspace-relative paths resolve within the transcript's own session first. When absent in the Planner's own worktree, the UI may surface a read-only candidate match from direct delegated children ONLY if the affordance and confirmation sheet explicitly display the matched child session ID and repository provenance (`Review chg-... in <repo> (<child>)`) — or directly when the message cites an explicit `doc-<8>` ID.
  - **Server authority:** Web uses matchers *solely* to render clickable review affordances; Controller and Machine always execute authoritative authorization, reads, digest computation, and state verification.
- **Universal `docs.present` admission:**
  - In **M1**, `docs.present` accepts `{ kind: "resource", uri }` for references that resolve through active drivers to existing persisted kinds (`workspace_file`, `vasco_spec`), while legacy `{ kind: "vasco_spec", ... }` remains supported as a wire-compatible alias.
  - In **M2**, a storage migration adds `source_kind = 'plugin_resource'` plus `resource_uri`, `plugin_id`, `plugin_version`, and `plugin_digest` columns so external-URI Plugin resources (such as GitHub PRs or Construct URLs) persist with full provenance across `archived`/`detached` states.

### Layer 2: Unified `ReviewProjection`, `Verification`, and `ApprovalAction`

Every reviewable resource projects into one Core-typed additive structure (`review_projection`) alongside backward-compatible v1 fields:

| Field | Contract |
| --- | --- |
| `resource` | `{ kind, plugin?: { id, version, digest, capability }, canonical_uri, provenance: { machine_id?, repo?, branch?, head_sha?, label } }` |
| `lifecycle` | Closed 6-state lifecycle: `live \| unavailable \| archived \| removed \| deleted_draft \| detached` |
| `content` | Closed Core renderer enum (`markdown_bilingual \| code_diff \| structured_card`), bounded `text`, optional `previous_text`, `truncated` |
| `verification` | `{ canonical_digest?, derived_state?, approvable, blocked_reason?, baseline_ref? }` — always Controller/driver-derived, never agent-supplied |
| `approval_action` | `{ kind: "prompt_directive" \| "relay_directive", summary_label, directive }` — server-generated authoritative directive; Web never constructs tool-specific CLI commands |

- **Strict wire backward compatibility (H3):** Older Web/PWA clients (`web/src/api/pinnedDocsApi.ts:134,158`) and `agent_api.rs` SDK types enforce closed whitelists on legacy `state` and `source_kind` and reject the entire list/detail payload on unknown enum values. Therefore:
  - Controller MUST continue emitting legacy closed values on `state` (emitting `"closed_in_git"` rather than `"archived"`) and `source_kind` until client floors advance; generalized `lifecycle` and `resource` travel in **new optional additive fields**.
  - In M1, Web's `pinnedDocsApi.ts` validators (`validMetadata`, `checkedDetail`) are upgraded to degrade unknown future `lifecycle`/`source_kind` values to a safe read-only fallback instead of rejecting the whole list/detail view.
- **Verify-then-approve on transcript references:** When an assistant message quotes a verification digest/token alongside a recognized reference, opening the review panel compares the Controller-derived `verification.canonical_digest` against the quoted token; any mismatch blocks approval and shows an explicit mismatch warning.

### Layer 3: Single-owner pin and cross-session delegation review (plugin-agnostic)

- **Single-owner pin invariant:** A pinned document ALWAYS belongs to the session that physically owns the source workspace/context (`owner_session_id`, e.g., the delegated Executor). Matrix never creates dual-session pin rows or duplicates `doc_id` under the Planner. Purge, retention, archive lookup, `doc_id`-keyed annotations (`req-7h3m2r`), and session-local `active_spec_id` (`req-7h3m2n`) remain untouched.
- **No arbitrary cross-session reads:** Cross-session projection is strictly bounded to direct persisted delegation relationships (`DELEGATION_TASK_PREFIX{child}.planner == planner_id`, plus owner-verified `continued_from` successor resolution) for the same owner, rechecked on every read. Arbitrary same-owner lateral reads across unrelated sessions remain prohibited to preserve Provider/account isolation.
- **Authoritative approval target resolution (preserving `writableSession`):**
  - `writableSession(session)` (`web/src/desktop/tiling/stageModel.ts:31`) is **NOT changed** — humans retain direct composer/steering access to delegated Executor sessions.
  - Controller computes an authoritative read-only **`approval_target_session_id`** (projected on `PinnedDocDetail` and session delegation metadata; never derived from display-only `sidebar_parent_id`) following the same precedence as `peer_notices/registry.rs::input_parent`:
    1. Persisted `DELEGATION_TASK_PREFIX{child}.planner` if still same-owner, visible, and writable;
    2. Otherwise, the live writable successor reached via owner-verified `continued_from` handoff (Replace) or the oldest open same-owner watch in `peer_watches.input_parent`;
    3. Otherwise `null` (fail closed: `"Planner unavailable"`) — NEVER falling back to writing approval directly into the delegated child session.
  - For standalone sessions, `approval_target_session_id` equals `owner_session_id`. For managed children (`execution_binding`), it resolves to the parent session.
- **All approval entrypoints unified:** Every approval path MUST route through one shared `resolveApprovalTarget` + relay prompt builder:
  - `DesktopDocReview` (`useReviewTarget.ts`, `useReviewApproval.ts`, `ConfirmApproveSheet.tsx`, `quickApprovalMatches`);
  - Pinned-doc card & sidebar quick approval (`web/src/pinnedDocs/usePinnedReviewActions.ts`, `web/src/pinnedDocs/approval.ts`: `approvalRefreshMatches` reloads and verifies the **source** document on `doc.session_id`, while `requireCurrentAgentContext`, `writableSession`, and `qAdd` operate on the **target** `approval_target_session_id`);
  - Mobile pinned-doc/review sheets (`MobilePinnedDocSheet.tsx` and mobile approval handlers).
- **Relay directive & dual-endpoint confirmation:**
  - When `approval_target_session_id != owner_session_id`, Controller/Core wraps `approval_action.directive` into an explicit **relay directive** binding source session ID, `delegation_task_id`, provenance (repo/branch/HEAD), `canonical_uri`, `doc_id`, and `canonical_digest` (`Relay only to session <source>; do not execute here`).
  - `ConfirmApproveSheet` and `quickApprovalMatches` bind both endpoints (`Send to: <Target Planner>` and `Approves: <resource provenance + source session>`) and recheck live delegation validity, target writability, live document status, and digest at confirm time.
  - **Honest M1 vs M3 relay trust model:** The human review UI NEVER approves an agent-supplied digest; it always binds the Controller-derived `canonical_digest`. Between Planner and Executor in M1, cryptographic binding holds end-to-end when the target CLI recomputes and verifies the digest on disk (e.g. `vasco spec approve --digest`); for resources without CLI digest verification, M1 relays remain advisory until M3's Controller-issued `approval_grant` closes Planner spoofing.
- **Planner discovery, Attention, and DB-only notices:**
  - M1 adds a minimal, single-column additive migration (PostgreSQL + SQLite, registered in `copy.rs` and `migration_policy.rs`): `request_feedback BOOLEAN NOT NULL DEFAULT FALSE` on `session_pinned_docs`, persisted atomically when `docs.present` commits.
  - Planner right-side Review Tabs and `␣F` switcher expose a lazy-loaded read-only **Delegated** group projecting active pinned and discoverable review items of direct delegated children without polluting Planner's own `active_spec_id`.
  - Active child pins with `presented_by = 'agent'` and `request_feedback = TRUE` surface as independent Attention items (described accurately as awaiting review/feedback; no batch-approve shortcut).
  - `peer_notices/pending.rs` appends a DB-only `pending_reviews` line counting/listing active child pins with `presented_by = 'agent' AND status = 'active' AND request_feedback = TRUE` — NEVER performing Machine worktree I/O or running evaluators on the notice hot path.
  - `EXECUTOR_CONTRACT_V3` and `EXECUTOR_CONTRACT_V3_GOAL` (`delegate.rs`) add one aligned, tool-agnostic rule: *Only when the brief or repository policy requires human approval of a reviewable document/spec/URL, present it via `docs.present` first (presenting is not asking the human), then stop with `STATUS: needs_context` naming the `doc_id`; when the planner relays an explicit approval citing `doc_id` and digest, execute the approved step.*
- **Controller Git/mutation boundary preserved:** Controller never mutates repository Git state or runs CLI approval commands directly.

### Layer 4: Plugin contracts and M2/M3 tamper-proof handoff

- Reuses Matrix's existing signed Plugin lifecycle (`specs/domains/plugin-releases.md`, `docs/workspace-extensions.md`, `docs/session-extension-plugins.md`) rather than introducing a second extension marketplace.
- Because `WorkspaceExtensionContract` uses `#[serde(deny_unknown_fields)]` and Machine hello advertises supported payload schemas (`req-5r8c2c`), adding `recognizers` to Plugin contracts requires workspace payload schema 3 (Plugin SDK + Machine decoder + Controller + Web).
- Generic `approval_grant` (M3): upon human confirmation in `ConfirmApproveSheet`, Controller records a short-lived grant binding `(owner, planner_session, source_session, doc_id, canonical_digest, operation_id)`; the Planner relays via `queue.submit { approval_ref }`, which Controller verifies against target session before expanding into a Controller-authenticated approval envelope.

## Migration / Compatibility

Respects `adr-4p2k7j` independent release boundaries across three milestones (M2 and M3 may share one Machine maintenance rollout if preferred):

1. **Milestone 1 — Core Generic Protocol & Cross-Session Delegation Review (Controller + Web + 1-column additive migration; zero Machine/Worker restart):**
   - Additive PG + SQLite migration adding `request_feedback BOOLEAN NOT NULL DEFAULT FALSE` on `session_pinned_docs` (existing baseline migrations remain untouched).
   - Introduce Controller `ReviewResourceDriver` registry, additive `review_projection` (`resource`, `lifecycle`, `verification`, `approval_action`), `approval_target_session_id` resolution (with Replace/watch fallback), and advertised declarative recognizer endpoint.
   - Move Vasco digest/directive logic behind an internal gated `vasco_spec_v1` Controller driver (silent when Vasco is absent); remove Vasco path regexes and CLI prompt construction from Web (`reviewSnapshot.ts`, `useReviewApproval.ts`, `specArtifactModel.ts`, `SpecMetadataCard.tsx`, `usePinnedDocSwitcher.ts`, `pinnedDocsApi.ts` fallback handling).
   - Unify all approval entrypoints (`useReviewTarget`, `usePinnedReviewActions` / `pinnedDocs/approval.ts`, Mobile review sheets) on `resolveApprovalTarget` without altering `writableSession`; ship dual-bound `ConfirmApproveSheet` + Relay Prompt, Planner **Delegated** projection + Attention items, DB-only `pending_reviews` line in `peer_notices/pending.rs`, updated `EXECUTOR_CONTRACT_V3`, and transcript recognizer + verify-then-approve UI.
   - *Backward compatibility:* Legacy `state` (`closed_in_git`) and `source_kind` (`vasco_spec`) wire fields remain within their v1 closed enums; new fields are optional and additive; upgraded Web degrades unknown future values safely to read-only.
   - *Pre-implementation check:* Verify in `dravengarden/vasco` that `vasco spec approve --digest` strictly recomputes disk content and exits non-zero on digest mismatch.

2. **Milestone 2 — Multi-Plugin Validation via `plugins/github` (Plugin SDK + Machine decoder + Controller + Web + PG/SQLite migration + GitHub Plugin 0.3):**
   - Bump workspace payload schema to 3 (`req-5r8c2c`) adding declarative `recognizers` to `WorkspaceExtensionContract`.
   - Add PG + SQLite migration for `source_kind = 'plugin_resource'`, `resource_uri`, `plugin_id`, `plugin_version`, and `plugin_digest`.
   - Update `plugins/github/contract.json` with PR/Issue URI recognizers and `docs.present { kind: "resource", uri }` resolution through the M1 `ReviewResourceDriver` pipeline, proving zero Vasco assumptions remain in Core or Web.

3. **Milestone 3 — Installable `plugins/vasco` & Tamper-Proof `approval_grant` (Machine + Worker + Plugin SDK release schema bump):**
   - Extract the internal Vasco driver out of Controller into installable/uninstallable first-party `plugins/vasco` (Plugin release schema bump adding `session_tool` + `review_resource` capability, per-Machine CLI artifact pinning, per-Provider isolated Matrix×Vasco skill overlay, evaluator↔CLI version & digest-domain parity guard).
   - Generalize or move Vasco-specific requirements (`req-7h3m2k`, `req-7h3m2m`, `req-7h3m2n`) to the active review driver / `plugins/vasco` contract.
   - Update Machine-bundled `src/agent_mcp.rs` (`INSTRUCTIONS`) and `dispatch-plan` skill copy on the Machine release boundary.
   - Ship generic Controller-issued `approval_grant` + `queue.submit { approval_ref }` relay across all resource kinds.

4. **Living Spec registration:** At close time, register `specs/architecture/reviewable-resources.md` in `specs/vasco-spec.ts` under the `spec-review` area. Target mapping for Delta requirements below: `req-rr1c01`, `req-rr1c02`, `req-rr1c05` → `specs/architecture/reviewable-resources.md`; `req-rr1c03`, `req-rr1c04`, `req-7h3m2p`, `req-7h3m2q` → `specs/ui/spec-review.md`.

## Delta

### ADDED req-rr1c01: Core review shell is plugin-agnostic

Target: `specs/architecture/reviewable-resources.md`.

Matrix Core owns the generic reviewable-resource contract (`ResourceRef`,
declarative recognizers, additive `review_projection` with `lifecycle`,
`verification`, and `approval_action`, closed Core renderers, and legacy wire
compatibility). Web shells never dispatch on a Plugin ID or synthesize
tool-specific path regexes or CLI approval commands (completed in M1);
Controller extracts all remaining built-in tool drivers into installable
Plugins in M3 so uninstalled or inactive Plugins contribute zero recognizers,
evaluation calls, UI affordances, or agent guidance.

- Legacy wire `state` and `source_kind` fields remain within their closed v1
  enumerations while generalized `lifecycle` and `resource` travel in optional
  additive fields; upgraded Web validators degrade unknown future values to
  read-only display rather than failing the list or detail view.
- Planned M1 tests: `web/src/api/pinnedDocsApi.test.ts` (unknown `lifecycle` /
  `source_kind` degrades to read-only), `web/src/desktop/docReview/reviewSnapshot.test.ts`
  (renders and approves strictly from server-supplied `approval_action` without
  tool-specific regex or CLI synthesis), `components/server-runtime/src/server/pinned_docs/tests.rs`
  (gated Vasco driver emits zero recognizers/evaluations when unavailable).

- Verified-by: `check:check-compact`

### ADDED req-rr1c02: Declarative recognizers with authoritative verification

Target: `specs/architecture/reviewable-resources.md`.

Active Plugins declare bounded, data-only URI or workspace-path matchers (no
executable code or arbitrary regex; bounded segment count, closed variable
character classes, and bounded message scan budget). Specific active Plugin
matchers take precedence over Core's generic `workspace_file` fallback;
overlapping matchers between distinct Plugins fail closed to explicit
disambiguation. Web renders clickable review affordances from advertised
matchers, while Controller and Machine perform all authorization, reads, and
canonical digest/state derivation. When a transcript message quotes a
verification digest alongside a recognized reference, approval is blocked
unless the Controller-derived `canonical_digest` matches it verbatim.

- Planned M1 tests: `components/server-runtime/src/server/pinned_docs/tests.rs`
  (matcher bounds validation, Plugin-over-Core precedence, Plugin-vs-Plugin
  fail-closed conflict), `web/src/desktop/docReview/reviewSnapshot.test.ts`
  (quoted transcript digest mismatch blocks approval and shows warning).

- Verified-by: `check:check-compact`

### ADDED req-rr1c03: Single-owner pins with delegated read-only projection

Target: `specs/ui/spec-review.md`.

Pinned reviewable documents remain owned solely by the physical source session
that owns the workspace or context. Direct delegated children are projected
read-only into the Planner's review switcher (`Delegated` group) and Attention
surface without duplicating `doc_id`, splitting annotations, polling remote
worktrees on notice paths, or polluting the Planner's own `active_spec_id`.
Cross-session projection is authorized exclusively by persisted direct
delegation membership (plus owner-verified successor resolution) for the same
owner and never enables lateral reads across unrelated sessions.

- Planned M1 tests: `components/server-runtime/src/server/pinned_docs/tests.rs`
  (delegated child projection authorized only for direct planner; arbitrary
  same-owner session rejected; planner `active_spec_id` unaffected by child
  pins).

- Verified-by: `check:check-compact`

### ADDED req-rr1c04: Delegation approval routing and relay binding

Target: `specs/ui/spec-review.md`.

Controller computes authoritative `approval_target_session_id` from persisted
delegation metadata (with owner-verified `continued_from` Replace successor and
`peer_watches.input_parent` fallback, never from display-only
`sidebar_parent_id`), while leaving general session `writableSession`
unchanged. Every approval entrypoint (`DesktopDocReview`, pinned-doc
`usePinnedReviewActions` / `queuePinnedApproval`, and Mobile review sheets)
routes delegated and managed child approvals strictly through one shared
`resolveApprovalTarget` helper to the writable Planner; if no writable Planner
exists, approval fails closed (`Planner unavailable`) and never writes directly
into the child session. Cross-session approval wraps the server-provided
`ApprovalAction` in an explicit relay directive binding source session, task
ID, provenance, canonical URI, `doc_id`, and `canonical_digest`, confirmed in
`ConfirmApproveSheet` with both endpoints shown and revalidated at confirm time.

- Planned M1 tests: `web/src/desktop/docReview/reviewTarget.test.ts` (delegated
  child routes to Planner; Replace successor resolves; unavailable Planner fails
  closed; `writableSession` stays true for Executor composer),
  `web/src/pinnedDocs/pinnedDocs.test.ts` (`queuePinnedApproval` refreshes
  source doc on child session and enqueues relay prompt on Planner session).

- Verified-by: `check:check-compact`

### ADDED req-rr1c05: Universal resource presentation and DB-only pending notices

Target: `specs/architecture/reviewable-resources.md`.

`docs.present` admits `{ kind: "resource", uri }` references alongside Core
document kinds while preserving legacy `vasco_spec` wire compatibility, and
persists `request_feedback` on `session_pinned_docs` atomically.
`EXECUTOR_CONTRACT_V3` and `EXECUTOR_CONTRACT_V3_GOAL` instruct Executors in
tool-agnostic terms: when the brief or repository policy requires human
approval of a reviewable deliverable, present it via `docs.present` before
stopping with `needs_context` naming the `doc_id`, and execute explicit
planner-relayed approvals citing `doc_id` and digest. `peer_notices` appends a
DB-only `pending_reviews` line for active agent-presented child pins with
`request_feedback = TRUE` without performing Machine worktree I/O or evaluator
calls.

- Planned M1 tests: `components/server-agent-api/src/server/agent_api/docs.rs`
  (`docs.present` `resource` admission and `request_feedback` persistence),
  `components/server-runtime/src/server/peer_notices/pending.rs` (DB-only
  `pending_reviews` line emitted for active child pins with
  `request_feedback = true` and zero Machine I/O).

- Verified-by: `check:check-compact`

### MODIFIED req-7h3m2p @ sha256:f03ba803421b: Approval binds the reviewed resource

Target: `specs/ui/spec-review.md`.

Approval of a verified reviewable resource (including a Vasco change package)
must use the Controller's canonical digest and server-generated
`ApprovalAction` for the exact reviewed URI/path and resource identity, never
an annotation hash, client-synthesized CLI command, or agent-supplied digest in
the human review UI.

- Content or governance metadata changes invalidate the reviewed digest;
  amended resources retain their approved baseline as the comparison diff.
- Truncated previews have no approvable digest. Stale, unavailable, archived
  (`closed_in_git`), removed, deleted-draft, and detached views block approval,
  even if the old bytes remain readable. Reconnection alone does not make a
  non-live view approvable.
- Chinese-only approval requires every translatable unit verified; English
  and bilingual review do not require translation completion.
- The staged or queued prompt uses the Controller-provided directive (wrapped
  in a relay directive for delegated sources); Chinese-only prompts identify
  the verified translated view. In M1, Planner-to-Executor relay integrity
  relies on target drivers whose CLI recomputes and verifies the digest on disk
  (such as `vasco spec approve --digest`), while non-verifying resources remain
  advisory until M3's Controller-issued `approval_grant` lands.

- Verified-by: `test:components/server-runtime/src/server/spec_review/tests.rs::canonical_file_digest_binds_reviewed_bytes_and_metadata_and_approved_blob`
- Verified-by: `test:components/server-runtime/src/server/spec_review/tests.rs::truncated_file_and_blob_are_never_approvable`
- Verified-by: `test:web/src/desktop/docReview/reviewSnapshot.test.ts::approval uses the pinned server digest, never the content/annotation hash`
- Verified-by: `test:web/src/desktop/docReview/reviewSnapshot.test.ts::new disk metadata digest, truncated, closed, unavailable and ZH-unverified all fail closed`
- Verified-by: `test:web/src/desktop/docReview/reviewSnapshot.test.ts::all five non-live states lock approval even while live reviewed bytes are retained`

### MODIFIED req-7h3m2q @ sha256:754bc0555c68: Feedback and approval have distinct targets

Target: `specs/ui/spec-review.md`.

Review notes may be staged in another writable session; approval is bound to
the authoritative writable `approval_target_session_id` — the originating
session for standalone sessions, or the resolved Planner (persisted planner,
owner-verified `continued_from` Replace successor, or `peer_watches.input_parent`)
for delegated and managed child sessions — independent of the visible Prompt
pin, leaving general `writableSession` unchanged, and never falling back to
writing directly into a delegated child across Desktop, pinned-doc quick
approval, or Mobile sheets.

- Ordinary approval stages the prompt; quick approval requires confirmation of
  the exact target session, source session/provenance, URI/path, snapshot, and
  canonical prompt before queue submission.
- Quick approval consumes its intent once, rechecks live eligibility and
  delegation validity, reloads and verifies the source document on
  `doc.session_id`, queues on `approval_target_session_id`, and never writes
  the composer draft.
- Pinned message approval identifies document, message, title, and revision;
  an incomplete identity is not approvable.

- Verified-by: `test:web/src/desktop/docReview/reviewTarget.test.ts::standalone approvals need the exact writable originating session`
- Verified-by: `test:web/src/desktop/docReview/reviewSnapshot.test.ts::quick approval confirms only the original session, reviewed bytes and canonical prompt`
- Verified-by: `test:web/src/desktop/docReview/reviewSnapshot.test.ts::non-Vasco pinned messages bind the approval to doc, message, title and revision label`

## Verification

- Verified-by: `check:check-compact`
- Verified-by: `manual:M1 cross-repo delegation smoke (Planner in columbus, Executor in storybook-canvas) confirming Delegated projection, digest verification on transcript link, dual-bound ConfirmApproveSheet, and Relay Prompt delivery`
