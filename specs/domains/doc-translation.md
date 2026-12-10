---
description: Read before changing block translation, viewport scheduling, deterministic verification or the Controller translation cache.
---

# Document translation

Translation is a derived reading view of canonical English, not an edit or
a parallel spec. Approval conditions belong to [Spec review](../ui/spec-review.md).

### req-9d4t6a: Canonical block segmentation

The reader segments Markdown by AST, retaining canonical source for quotes
and translation requests.

- Headings, list items and GFM table cells are translation units; table
  cells retain their logical row. Opaque blocks do not enter translation.
- Identical blocks have source-order occurrences. Fenced examples cannot
  become headings; long prose splits deterministically without breaking
  inline code.
- Reference links and footnotes share document-level definitions; a
  declared verification anchor is not evidence of a passing test.

- Verified-by: `test:web/src/desktop/docReview/blockSegmenter.test.ts::AST segmentation preserves headings, list items, GFM cells and opaque blocks`
- Verified-by: `test:web/src/desktop/docReview/blockSegmenter.test.ts::identical blocks receive source-order occurrences; fenced examples cannot become headings`
- Verified-by: `test:web/src/desktop/docReview/blockSegmenter.test.ts::long prose splits deterministically at sentence boundaries without breaking inline code`
- Verified-by: `test:web/src/desktop/docReview/blockSegmenter.test.ts::definitions inside list containers remain document-scoped`
- Verified-by: `test:web/src/desktop/docReview/blockReferences.test.ts::reference links share canonical definitions and repeated footnotes point to one canonical row`
- Verified-by: `test:web/src/desktop/docReview/blockReferences.test.ts::verification anchors expose declared type and file hints, not a fabricated pass`
- Verified-by: `test:web/src/desktop/docReview/translationModel.test.ts::table cells are units in their logical row, opaque blocks never enter translation`

### req-9d4t6b: Viewport work and result identity

Translation is lazy and must not gate reading the canonical text.

- English-only mode dispatches no batches. A reader has one active batch;
  scrolling replaces queued work with viewport work, not already dispatched
  work. Dispose drops UI ownership, not the HTTP request.
- A response must match the unit ID and source hash; missing, mismatched
  or empty verified results fail rather than marking the unit verified.
- Degradation stops automatic dispatch; retry is explicit. Full-document
  verification requires every translatable unit to be verified, including
  table cells not yet visible.

- Verified-by: `test:web/src/desktop/docReview/translationModel.test.ts::viewport changes cancel only queued batches, enabled EN never calls, dispatched work completes`
- Verified-by: `test:web/src/desktop/docReview/translationModel.test.ts::mismatched and unverified results stay non-verified; degraded retries are explicit`
- Verified-by: `test:web/src/desktop/docReview/translationModel.test.ts::table cells are units in their logical row, opaque blocks never enter translation`
- Verified-by: `test:web/src/desktop/docReview/apiContracts.test.ts::translation batches send exact canonical source and hashes, never abort dispatched work`

### req-9d4t6c: Deterministic verification

Verification compares exact multisets of protected source fragments, not
semantic equivalence. Nonempty translations are checked for:

- Inline code and verbatim RFC 2119 keywords outside code (negative phrases
  matched before their positive prefixes).
- Vasco requirement/change/decision IDs and legacy CR IDs.
- Declared verification anchors and HTTP(S) URLs.

A mismatch produces an unverified result and must not enter the persistent
translation cache. Verified means these structural checks passed, not that a
human assessed linguistic accuracy.

- Verified-by: `test:components/server-runtime/src/server/doc_translation/tests.rs::validator_catches_inverted_rfc2119_and_mismatched_ids`
- Verified-by: `test:components/server-runtime/src/server/doc_translation/tests.rs::unverified_blocks_are_not_cached_and_single_flight_dedupes`

### req-9d4t6d: Route-scoped verified cache

Cache identity binds exact source Markdown, target language, prompt version
and route identity. Route identity includes provider kind, endpoint, model and
normalized reasoning effort: equal model names on different endpoints must
not share entries.

- Concurrent requests for the same cache key share one upstream flight.
- Verified cache hits remain usable even when the budget disallows uncached
  work; unverified blocks must be translated again rather than reused as hits.
- The current quota bucket is provider kind plus endpoint, not a credential
  identity or model. The UTC-day counter is in memory and records completed
  upstream usage; it is an admission budget, not a hard token reservation.
- Cache writes preserve the first entry for a key. Hit timestamps are
  debounced for 24 hours; write-triggered LRU trim targets 256 MiB and
  50,000 rows. Clear supports one route or all entries.

- Verified-by: `test:components/server-runtime/src/server/doc_translation/tests.rs::route_hash_isolates_same_model_across_endpoints`
- Verified-by: `test:components/server-runtime/src/server/doc_translation/tests.rs::unverified_blocks_are_not_cached_and_single_flight_dedupes`

- Verified-by: `test:components/store/src/store/doc_translation_cache.rs::sqlite_doc_translation_cache_contract`
- Verified-by: `check:test-postgres`

### req-9d4t6e: Translation is opt-in and refresh-free

Translation is disabled by default. The default Codex route is
`codex/gpt-6-luna:low`; its subscription transport normalizes requested
`none` effort to `low`. An expired Codex access token fails closed without
mutating the auth file rather than refreshing credentials for document reading.

- Verified-by: `test:components/server-runtime/src/server/doc_translation/tests.rs::disabled_preference_is_default_and_route_label_remains_stable`
- Verified-by: `test:components/server-runtime/src/server/doc_translation/tests.rs::route_hash_isolates_same_model_across_endpoints`
- Verified-by: `test:components/server-runtime/src/server/doc_translation/tests.rs::codex_auth_precheck_fails_closed_on_expired_jwt_without_mutation`
