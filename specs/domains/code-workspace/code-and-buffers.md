---
description: Read before changing code reads, Review diffs, language intelligence or native buffer ownership.
---

# Code Review and owned buffers

### req-cw7a01: Review separates staged, unstaged and comparison intent

- Conflicts appear first as combined changes; partially staged paths can appear twice, once for each intent.
- Comparison is one combined queue; navigation follows visible tree order, not raw Git status order.

Source: `web/src/review/gitReviewModel.ts`.

- Verified-by: `test:web/src/review/gitReviewModel.test.ts::git review groups conflicts and duplicates partial changes by intent`
- Verified-by: `test:web/src/review/gitReviewModel.test.ts::review queue follows the change tree instead of Git status order`
- Verified-by: `test:web/src/review/gitReviewModel.test.ts::branch comparison creates one merge-base review queue`

### req-cw7a02: Git diff scopes preserve independent snapshots

Diff paths are literal, not glob patterns. Unborn repositories still distinguish staged and working snapshots; base-side reads must match the diff index, not the current working file.

Source: `src/code_review/git.rs`, `src/code_review/git/blob.rs`.

- Verified-by: `test:src/code_review/diff_tests.rs::literal_paths_select_only_the_requested_file_in_every_diff_view`
- Verified-by: `test:src/code_review/diff_tests.rs::unborn_repository_keeps_working_and_staged_snapshots_separate`
- Verified-by: `test:src/code_review/diff_tests.rs::a_diff_index_line_reads_back_its_exact_base_side`

### req-cw7a03: File paging preserves UTF-8 progress

File pages, including cached pages, must reassemble complete UTF-8 characters. An incomplete trailing character at EOF is an error, never a cursor that cannot progress.

Source: `src/code_review.rs`, `src/code_cache.rs`.

- Verified-by: `test:src/code_review/file_page_tests.rs::long_utf8_lines_reassemble_without_cutting_a_character`
- Verified-by: `test:src/code_review/file_page_tests.rs::cached_utf8_lines_reassemble_without_cutting_a_character`
- Verified-by: `test:src/code_review/file_page_tests.rs::incomplete_utf8_at_eof_is_an_error_not_a_nonprogressing_cursor`

### req-cw7a04: Content search is bounded and worktree-local

Search supports literal smart-case and regex queries; ignored, hidden and binary files are skipped and external symlinks are not followed. Invalid queries fail rather than producing unconstrained searches.

Source: `src/code_review/content_search.rs`.

- Verified-by: `test:src/code_review/content_search/tests.rs::literal_smart_case_skips_ignored_hidden_and_binary_files`
- Verified-by: `test:src/code_review/content_search/tests.rs::regex_paths_limits_and_invalid_input`
- Verified-by: `test:src/code_review/content_search/tests.rs::symlinks_out_of_the_worktree_are_not_followed`

### req-cw7a05: Structural symbols use bounded syntax parsing

Outline definitions nest by containment and positions use UTF-16 columns. Workspace symbol reads stay inside the root and return bounded results.

Source: `src/code_review/structure.rs`.

- Verified-by: `test:src/code_review/structure/tests.rs::rust_definitions_nest_by_containment_with_utf16_positions`
- Verified-by: `test:src/code_review/structure/tests.rs::worktree_reads_stay_inside_the_root_and_symbols_are_bounded`

### req-cw7a06: Check declarations and diagnostics are bounded

Review checks validate declarations from .cowboy/checks.json. Cargo primary spans are worktree-relative; TypeScript and generic line diagnostics are supported. Results cap at 1,000 diagnostics with explicit truncation.

Source: `src/code_review/checks.rs`.

- Verified-by: `test:src/code_review/checks/tests.rs::declarations_are_validated`
- Verified-by: `test:src/code_review/checks/tests.rs::cargo_messages_keep_primary_spans_relative_to_the_worktree`
- Verified-by: `test:src/code_review/checks/tests.rs::tsc_and_generic_lines`
- Verified-by: `test:src/code_review/checks/tests.rs::diagnostics_are_bounded`

### req-cw7a07: Diff loading shares requests without mixing revisions

Foreground and adjacent prefetch share one promise per session, path, diff scope, context, whitespace mode, comparison and change fingerprint. Observer cancellation does not cancel the shared load; failed entries are discarded.

Source: `web/src/review/diffCache.ts`.

- Verified-by: `test:web/src/review/diffCache.test.ts::diff cache deduplicates adjacent prefetch and foreground loads`

### req-cw7a08: Transient Review failures recover without revision movement

Transport failures and transient API statuses retry independently of a worktree revision change; durable answers and explicit AbortError do not retry. Backoff is 800 ms, 2 s, 5 s, 15 s, then 30 s.

A missing live read route for a current, visible Session is temporary
unavailability (503), not a missing resource (404). Recheck the original
Product credential and exact Session scope before distinguishing these
answers; unknown/foreign Sessions remain 404 and invalidated credentials
remain 401. A changed route requires a new request; no fallback or
filesystem read is permitted on the failed request.

Source: `web/src/review/reviewRecovery.ts`,
`components/server-code/src/server/code_reads.rs`.

- Verified-by: `test:web/src/review/reviewRecovery.test.ts::retry backs off and then holds one steady cadence`
- Verified-by: `test:web/src/review/reviewRecovery.test.ts::a reconnecting Machine and an offline phone both recover`
- Verified-by: `test:web/src/review/reviewRecovery.test.ts::a durable answer and an aborted load stay put`
- Verified-by: `test:components/server-code/src/server/code_reads/tests/authority.rs::disconnected_review_is_retryable_only_for_a_current_visible_session`

### req-cw7a09: Buffer ownership binds one target and lifetime

Preparation captures one session/path; open, read, observe and release use the original resource ID. The Service requires the original user and process even for terminal evidence. Capacity includes pending preparations; unknown owners cannot be evicted.

Source: `components/server-code-buffers/src/server/code_buffers/registry.rs`, `web/src/codeBuffers/owner.ts`.

- Verified-by: `test:web/src/codeBuffers/owner.test.ts::owner captures the target once and subsequent requests use only the original id`
- Verified-by: `test:components/server-code-buffers/src/server/code_buffers/registry/tests.rs::original_user_and_process_are_required_even_for_terminal_evidence`
- Verified-by: `test:components/server-code-buffers/src/server/code_buffers/registry/tests.rs::capacity_includes_pending_preparations_and_does_not_evict_unknown_owners`

### req-cw7a10: Owned buffer effects never replay after uncertainty

- Lost open is observed, not resent; an ambiguous DELETE cannot be rearmed by a later open observation.
- Cancelling a read observer retains the borrow until the operation drains; closing suppresses late presentation without discarding cleanup ownership.

Source: `web/src/codeBuffers/owner.ts`, `components/server-code-buffers/src/server/code_buffers/registry.rs`.

- Verified-by: `test:web/src/codeBuffers/owner.test.ts::lost open is observed, never resent, even when native evidence is prepared again`
- Verified-by: `test:web/src/codeBuffers/owner.test.ts::an ambiguous DELETE never rearms, even when a later query reports open`
- Verified-by: `test:web/src/codeBuffers/owner.test.ts::cancelled read observer cannot drop the borrow or publish a late result`

### req-cw7a11: Owned text pages correlate to exact content

Native text replies use the closed shared wire contract: original content identity, offset and snapshot must match. Fixed page bounds reject truncation, stalled continuation and substituted snapshots; mismatch is distinct from success.

Source: `src/code_buffer_read/text.rs`, `components/code-intelligence/schema-v2.json`.

- Verified-by: `test:src/code_buffer_read/tests/text.rs::text_pages_are_closed_and_match_original_content_offset_and_snapshot`
- Verified-by: `test:src/code_buffer_read/tests/text.rs::fixed_page_bounds_refuse_truncation_stalls_and_snapshot_substitution`

### req-cw7a12: Synchronization requires explicit single-use confirmation

- Original opened owner and authentic LF capture are prerequisites; preparation and preview alone never apply.
- Confirmation uses the exact path-free operation; an unknown Apply fences reads, close and retirement until exact evidence is available.

Source: `web/src/codeBuffers/owner.ts`, `web/src/codeBuffers/synchronization.ts`, `components/server-code-buffers/src/server/code_buffers/synchronization/registry.rs`.

- Verified-by: `test:web/src/codeBuffers/synchronization.test.ts::synchronization requires the original opened owner and an authentic LF capture`
- Verified-by: `test:web/src/codeBuffers/synchronization.test.ts::preparation and previews never Apply; confirmation uses one exact path-free continuation`
- Verified-by: `test:web/src/codeBuffers/synchronization.test.ts::unknown Apply fences buffer reads, close and retirement; late prepared/retired cannot erase uncertainty`

### req-cw7a13: Navigation groups retain acquisition and release evidence

Navigation requires original Open intent and authentic captured content. Preparation is inert; Execute is single-use and fences its source. Unknown acquisition or release is reconciled by the original group, never expiry or replay.

Source: `web/src/codeBuffers/navigation.ts`, `web/src/codeBuffers/owner.ts`, `components/server-code-buffers/src/server/code_buffers/navigation/registry.rs`.

- Verified-by: `test:web/src/codeBuffers/navigation.test.ts::navigation requires an original Open intent and authentic captured content before dispatch`
- Verified-by: `test:web/src/codeBuffers/navigation.test.ts::navigation preparation is inert; exact path-free Execute is single-use and fences its source`
- Verified-by: `test:components/server-code-buffers/src/server/code_buffers/navigation/registry/tests.rs::unknown_acquisition_and_release_never_expire_or_replay`

### req-cw7a14: Review does not silently downgrade owned views

An owned Review view serializes language and outline on the same original buffer; mismatched content is not reload, reopen, empty success or legacy fallback. Leaving while a read is pending fences new work and drains release.

Source: `web/src/review/ownedReviewBuffer.ts`.

- Verified-by: `test:web/src/review/ownedReviewBuffer.test.ts::Review serializes language and Outline on one original buffer`
- Verified-by: `test:web/src/review/ownedReviewBuffer.test.ts::Review mismatch is not reload, reopen, empty success or legacy fallback`
- Verified-by: `test:web/src/review/ownedReviewBuffer.test.ts::Review leaving during a read fences new work and drains release`

### req-cw7a15: Code responses require continuous workspace observation

Persisted enrollment and unambiguous live inventory must agree; identical
replacement connections or remove/re-add observations cannot revive a scope.
After I/O, changed context discards the response (including cache hits and
errors), returning Gone without the old ETag.

Source: `components/server-code/src/server/code_reads/workspace.rs`,
`components/server-code/src/server/code_reads.rs`.

- Verified-by: `test:components/server-code/src/server/code_reads/workspace/tests.rs::workspace_resolution_requires_both_live_and_persisted_unambiguous_inventory`
- Verified-by: `test:components/server-code/src/server/code_reads/workspace/tests.rs::workspace_read_scope_never_adopts_an_identical_replacement_connection`
- Verified-by: `test:components/server-code/src/server/code_reads/workspace/tests.rs::workspace_buffered_responses_discard_aba_even_for_cache_hits_and_errors`
