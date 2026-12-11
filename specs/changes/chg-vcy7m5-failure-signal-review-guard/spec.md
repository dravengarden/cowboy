# Repair typed failure verification boundaries

## Symptom & Reproduction

The completed Neon High implementation review of chg-jjpyt5 (call-gd8ws4tq) verified the task-owned repairs but found that a historical closed Vasco package can still authorize unrelated future signal-rule edits. Product HTTP responses can also bypass body-completion evidence when callers use native Response readers or intentionally ignore a successful response body. Two additional runtime defects concern normal nonblocking init evidence drainage and a backward clock during UI-writer restart.

## Root Cause

The approval evaluator searches all ancestors for closed packages instead of restricting closure evidence to the current integration range. Separately, the HTTP boundary defers completion until a typed body reader finishes, but legacy callers of response readers and status-only endpoints were not all migrated. The existing req-fs8gmv, req-fs4cxt, req-fs1rpk and req-fs6dgt already require the correct behavior. No requirement needs amendment.

## Fix & Regression Guard

This package requests fresh owner approval, under req-fs8gmv, for the following checker-rule changes only:

- `tools/failure-signals-approval.ts`: an open approved package in the rule edit's parent remains eligible. A closed package may authorize a same-integration repair only when its closure was introduced after the comparison base, with the existing matching committed checkpoint and relevant Vasco-Sync evidence. A closure already integrated at the base cannot authorize a later edit. Retain exact digest, merge-result and uncommitted-rule checks.
- `tools/failure-signals-typecheck.ts` and `tools/check-failure-signals.ts`: extend the existing type-aware gate to report native product Response body reads outside the typed HTTP reader boundary (including readers reached through aliases or injected transports). Permit specialized readers only through the explicit body-evidence boundary. Keep the scan read-only, dev-only, and on the existing pinned TypeScript toolchain. No runtime evaluator dependency is introduced.
- `tools/failure-signals-scan.ts` and `tools/failure-signals-diff.ts`, if needed to connect and protect the above check: preserve all existing signal reductions, producer checks and approval-controlled dependencies. Do not introduce an exemption or raise any baseline.

Add regression fixtures for an already integrated closure, a fresh approved package, and raw Response body reads; migrate the affected HTTP callers without changing their product operations or access settings. Explicitly finish intentionally status-only requests, preserve body-read abort/timeout/parse classification, and avoid duplicate terminal signals.

The other two reviewed implementation defects are existing-contract fixes: treat a bounded nonblocking pipe's WouldBlock as expected exhaustion while preserving actual init failure reports and child cleanup; preserve the durable arrival watermark across a backward restart clock and record only the affected date-scoped uncertainty, allowing ingestion to resume once the clock catches up.

Machine source changes are tested but not activated. Production releases remain Controller then Web only. No product Store migration, account-setting change, worker-pin advance, or Living Spec text change.

## Delta

None. This is an implementation repair within the existing requirements, not a replacement or amendment of chg-jjpyt5.

## Verification

- Verified-by: check:failure-signals-check
- Verified-by: check:failure-signals-approval-check
- Verified-by: check:check-compact

The regression tests must fail before the repair and pass after it. Verify the exact integrated revision and the actual Controller/Web activation receipts before reporting completion.
