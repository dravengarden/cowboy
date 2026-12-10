---
description: Review session-scoped spec inspection, immutable snapshots, annotation identity and approval when changing the document reader.
---

# Spec review

Canonical English in Git governs approval; the reader presents evidence and
stages feedback, not a second spec lifecycle.

### req-7h3m2k: Session-scoped inspection

The Controller inspects the selected Session's workspace through its existing
Code read authority, including when that workspace is remote.

- List, file and blob reads are session-scoped; remote bytes and Git history
  come from Machine Code operations, not Controller-local filesystem paths.
- The pinned Vasco evaluator derives state and package digest from a finite
  bundle of text, without running repository code. Cache identity includes
  session, HEAD and bundle contents.
- Missing specs or evaluator produce a diagnostic and no approval digest;
  readable source remains available for review.
- The separate pin mutation changes session metadata, not repository files.

- Verified-by: `test:components/server-runtime/src/server/spec_review/tests/remote.rs::protocol70_file_snapshot_and_blob_never_use_controller_paths`
- Verified-by: `test:components/server-runtime/src/server/spec_review/tests.rs::evaluated_bundles_cache_by_session_bytes_and_head_with_isolated_process`
- Verified-by: `test:components/server-runtime/src/server/spec_review/tests.rs::unavailable_specs_and_evaluator_are_diagnostic_not_route_failures`
- Verified-by: `test:web/src/desktop/docReview/apiContracts.test.ts::spec inspection clients use the Controller contract and pin only session metadata`

### req-7h3m2m: Vasco discovery compatibility

Workspace discovery accepts Vasco API versions 2 and 3 only with the
advertised `spec-v1` feature. Invalid configuration or malformed index output
is diagnosed per workspace; warnings do not hide active specs.

- Verified-by: `test:components/server-code/src/server/code_context.rs::spec_v1_projects_active_specs_on_api_v2_and_v3`
- Verified-by: `test:components/server-code/src/server/code_context.rs::harness_fallback_requires_the_advertised_spec_feature`
- Verified-by: `test:components/server-code/src/server/code_context.rs::spec_config_failure_and_malformed_index_are_diagnosed_per_workspace`
- Verified-by: `test:components/server-code/src/server/code_context.rs::spec_index_warnings_do_not_hide_active_specs`
- Verified-by: `test:components/server-code/src/server/code_context.rs::unsupported_api_versions_are_diagnosed_even_with_spec_v1`

### req-7h3m2n: Selection and immutable closure

Selection precedence is a human session pin, then the latest active
agent-presented Vasco spec, then a touched change. The switcher groups
pinned, modified, active, Living Specs and artifact paths without duplication.

- A human pin survives disappearance from the worktree; clearing it restores
  automatic selection.
- Only an actual reachable closing commit with the matching trailer and
  removed package qualifies for the archive. Read the exact Markdown and
  metadata from that commit's first parent, not current disk.
- A still-present invalid package is not replaced with an older archive.

- Verified-by: `test:components/server-runtime/src/server/spec_review/tests.rs::worktree_and_branch_changes_promote_active_spec_and_pin_overrides`
- Verified-by: `test:components/server-runtime/src/server/spec_review/tests.rs::pinned_closed_snapshot_is_the_exact_first_parent_not_current_worktree`
- Verified-by: `test:components/server-runtime/src/server/spec_review/tests.rs::pin_does_not_claim_other_branch_or_prose_mentioned_closure`
- Verified-by: `test:web/src/desktop/artifacts/specArtifactModel.test.ts::switcher sorts pinned, modified, active, living and artifact paths without duplicates`
- Verified-by: `test:web/src/desktop/artifacts/specArtifactModel.test.ts::a closed pinned change retains the known path and an immutable C^1 snapshot`

### req-7h3m2p: Approval binds the reviewed package

Approval of a Vasco change must use the Controller's canonical package digest
for the exact reviewed path and change ID, never an annotation or file hash.

- Markdown or governance metadata changes invalidate the reviewed digest;
  amended changes retain the approved blob as the comparison baseline.
- Truncated previews have no approvable digest. Stale, unavailable, closed,
  removed, deleted-draft and detached views block approval, even if the old
  bytes remain readable. Reconnection alone does not make a non-live view
  approvable.
- Chinese-only approval requires every translatable unit verified; English
  and bilingual review do not require translation completion.
- The staged prompt names the digest, approval command and checkpoint;
  Chinese-only prompts identify the verified translated view.

- Verified-by: `test:components/server-runtime/src/server/spec_review/tests.rs::canonical_file_digest_binds_reviewed_bytes_and_metadata_and_approved_blob`
- Verified-by: `test:components/server-runtime/src/server/spec_review/tests.rs::truncated_file_and_blob_are_never_approvable`
- Verified-by: `test:web/src/desktop/docReview/reviewSnapshot.test.ts::approval uses the pinned server digest, never the content/annotation hash`
- Verified-by: `test:web/src/desktop/docReview/reviewSnapshot.test.ts::new disk metadata digest, truncated, closed, unavailable and ZH-unverified all fail closed`
- Verified-by: `test:web/src/desktop/docReview/reviewSnapshot.test.ts::all five non-live states lock approval even while live reviewed bytes are retained`

### req-7h3m2q: Feedback and approval have distinct targets

Review notes may be staged in another writable session; approval is bound to
the writable originating session, independent of the visible Prompt pin.

- Ordinary approval stages the prompt; quick approval requires confirmation of
  the same session, path, snapshot and canonical prompt before queue submission.
- Quick approval consumes its intent once, rechecks live eligibility and
  never writes the composer draft.
- Pinned message approval identifies document, message, title and revision;
  an incomplete identity is not approvable.

- Verified-by: `test:web/src/desktop/docReview/reviewTarget.test.ts::standalone approvals need the exact writable originating session`
- Verified-by: `test:web/src/desktop/docReview/reviewSnapshot.test.ts::quick approval confirms only the original session, reviewed bytes and canonical prompt`
- Verified-by: `test:web/src/desktop/docReview/reviewSnapshot.test.ts::non-Vasco pinned messages bind the approval to doc, message, title and revision label`

### req-7h3m2r: Annotations survive revision and pin changes

Unsent annotations belong to the document, not its revision: immutable pin ID
when pinned, otherwise session and path.

- Match exact block hash and source-order occurrence first; then match
  section and quote approximately. Unmatched notes remain visible as
  orphaned with the original English quote.
- On pin migration, preserve existing destination edits and retire source
  notes only after successful storage. Repeating migration must not resurrect
  retired notes.
- Compiled feedback excludes resolved notes, retains canonical English
  quotes and identifies the originating pinned doc/session. Translated-view
  feedback tells the agent to edit the English source and includes only a
  bounded translated excerpt.

- Verified-by: `test:web/src/desktop/docReview/annotations.test.ts::v2 key follows session and document, not a revision`
- Verified-by: `test:web/src/desktop/docReview/annotations.test.ts::exact occurrences, fuzzy changes and orphans retain their original English quote`
- Verified-by: `test:web/src/desktop/docReview/annotations.test.ts::doc keys are immutable across retargeting and detachment and never collide with v2 paths`
- Verified-by: `test:web/src/desktop/docReview/annotations.test.ts::pin migration moves legacy notes, preserves destination edits and is idempotent`
- Verified-by: `test:web/src/desktop/docReview/annotations.test.ts::a failed pin migration never retires the original annotations`
- Verified-by: `test:web/src/desktop/docReview/annotations.test.ts::quotes multiline canonical passages and excludes resolved notes`
- Verified-by: `test:web/src/desktop/docReview/annotations.test.ts::Chinese comments include a bounded translated view but canonical quotes remain English`
- Verified-by: `test:web/src/desktop/docReview/annotations.test.ts::pinned notes carry their document and originating session even when staged elsewhere`

### req-7h3m2s: Review command ownership

Reader commands are registered in the Desktop command registry and scoped to
the reader region; they must yield to IME and must not be invocable through
the palette when disabled. Navigation, notes and approval are distinct actions.

- Verified-by: `test:web/src/desktop/docReview/docReviewCommands.test.ts::the actual doc commands register without conflicts against workspace paths and review regions`
- Verified-by: `test:web/src/desktop/docReview/docReviewCommands.test.ts::every registered command yields to IME, and disabled actions cannot be invoked by the palette`
