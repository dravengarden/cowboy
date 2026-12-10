---
description: Read before changing Core reviewable-resource contracts, declarative recognizers, ReviewProjection, universal docs.present resource admission or Plugin review drivers.
---

# Reviewable resources

Matrix Core owns generic review, reference recognition, verification
projection, and delegation approval routing; Core and Web shells never
dispatch on a Plugin ID or synthesize third-party tool commands. Plugins
supply domain-specific recognizers, verification drivers, directive templates,
and optional session tools through signed contracts.

### req-rr1c01: Core review shell is plugin-agnostic

Matrix Core owns the generic reviewable-resource contract (`ResourceRef`,
declarative recognizers, additive `review_projection` with `lifecycle`,
`verification`, and `approval_action`, closed Core renderers, and legacy wire
compatibility). Web shells never dispatch on a Plugin ID or synthesize
tool-specific path regexes or CLI approval commands (M1); Controller extracts
remaining built-in tool drivers into installable Plugins in M3 so uninstalled
or inactive Plugins contribute zero recognizers, evaluation calls, UI
affordances, or agent guidance.

- Legacy wire `state` and `source_kind` fields remain within their closed v1
  enumerations while generalized `lifecycle` and `resource` travel in optional
  additive fields; upgraded Web validators degrade unknown future values to
  read-only display rather than failing the list or detail view.

Source: `components/server-runtime/src/server/pinned_docs/resources.rs`,
`web/src/api/pinnedDocsApi.ts`, `web/src/desktop/docReview/reviewSnapshot.ts`.

- Verified-by: `test:web/src/api/pinnedDocsApi.test.ts::unknown future source_kind and state degrade safely to read-only`
- Verified-by: `test:web/src/desktop/docReview/reviewSnapshot.test.ts::approval uses the pinned server digest, never the content/annotation hash`
- Verified-by: `test:components/server-runtime/src/server/pinned_docs/tests.rs::gated_vasco_driver_emits_zero_recognizers_when_unavailable`

### req-rr1c02: Declarative recognizers with authoritative verification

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

Source: `components/server-runtime/src/server/pinned_docs/resources.rs`,
`web/src/desktop/docReview/reviewRecognizers.ts`,
`web/src/pinnedDocs/TranscriptReviewChips.tsx`.

- Verified-by: `test:components/server-runtime/src/server/pinned_docs/tests.rs::declarative_recognizers_enforce_bounds_precedence_and_plugin_conflict`
- Verified-by: `test:web/src/desktop/docReview/reviewSnapshot.test.ts::quoted transcript digest mismatch blocks approval and shows warning`
- Verified-by: `test:web/src/pinnedDocs/pinnedDocs.test.ts::delegated reviews project into palette Delegated group and transcript scanner recognizes advertised patterns`

### req-rr1c05: Universal resource presentation and DB-only pending notices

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

Source: `components/server-runtime/src/server/pinned_docs/source.rs`,
`components/server-runtime/src/server/peer_notices/pending.rs`,
`components/server-agent-api/src/server/agent_api/control/delegate.rs`.

- Verified-by: `test:components/server-runtime/src/server/pinned_docs/tests.rs::delegated_reviews_authorize_direct_planner_only_and_preserve_active_spec`
