---
description: Canonical session residency links and historical migration evidence.
---

# Lazy session residency

The [session residency Living Spec](../../specs/domains/execution/session-residency.md) separates implemented Phase 1 from the owner-intended end state. The proposed [single-writer Session mutation actor](session-mutation-actor.md) remains a separate design and acceptance track.

[Archived original at 68fa6edae](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/architecture/session-residency.md).

## Motivation and budget

[req-4rnzs5](../../specs/domains/execution/session-residency.md#req-4rnzs5-residency-changes-require-equivalence-and-bounded-work-evidence), [req-9z05jr](../../specs/domains/execution/session-residency.md#req-9z05jr-residency-follows-work-not-retained-history-owner-target). [Historical migration/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/architecture/session-residency.md#motivation-and-budget).

## Target model

[req-9z05jr](../../specs/domains/execution/session-residency.md#req-9z05jr-residency-follows-work-not-retained-history-owner-target), [req-ydt3st](../../specs/domains/execution/session-residency.md#req-ydt3st-startup-metadata-shells-do-not-load-cold-history). [Historical migration/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/architecture/session-residency.md#target-model).

## Access and concurrency

[req-69cxxv](../../specs/domains/execution/session-residency.md#req-69cxxv-full-state-ingress-hydrates-one-fenced-canonical-tail), [req-ydt3st](../../specs/domains/execution/session-residency.md#req-ydt3st-startup-metadata-shells-do-not-load-cold-history). [Historical migration/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/architecture/session-residency.md#access-and-concurrency).

## Durable reducer and queue invariants

[req-69cxxv](../../specs/domains/execution/session-residency.md#req-69cxxv-full-state-ingress-hydrates-one-fenced-canonical-tail), [req-wjm7f3](../../specs/domains/execution/turns-steering-and-recovery.md#req-wjm7f3-queue-scheduling-is-independent-of-delivery-preference-and-stop), [req-6d3c5c](../../specs/domains/client-state-sync.md#req-6d3c5c-a-lagging-socket-is-closed-not-patched-over). [Historical migration/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/architecture/session-residency.md#durable-reducer-and-queue-invariants).

## Client projection

[req-9z05jr](../../specs/domains/execution/session-residency.md#req-9z05jr-residency-follows-work-not-retained-history-owner-target), [req-6d3c5c](../../specs/domains/client-state-sync.md#req-6d3c5c-a-lagging-socket-is-closed-not-patched-over), [req-6d2x7a](../../specs/domains/session-deletion-lifecycle.md#req-6d2x7a-trash-is-reversible-and-accepts-no-work). [Historical migration/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/architecture/session-residency.md#client-projection).

## Shippable migration

[req-ydt3st](../../specs/domains/execution/session-residency.md#req-ydt3st-startup-metadata-shells-do-not-load-cold-history), [req-69cxxv](../../specs/domains/execution/session-residency.md#req-69cxxv-full-state-ingress-hydrates-one-fenced-canonical-tail), [req-9z05jr](../../specs/domains/execution/session-residency.md#req-9z05jr-residency-follows-work-not-retained-history-owner-target). [Historical migration/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/architecture/session-residency.md#shippable-migration).

## Invariants, observability and acceptance

[req-4rnzs5](../../specs/domains/execution/session-residency.md#req-4rnzs5-residency-changes-require-equivalence-and-bounded-work-evidence), [req-4p2k7h](../../specs/architecture/platform-releases.md#req-4p2k7h-reboot-convergence-is-a-product-invariant). [Historical migration/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/architecture/session-residency.md#invariants-observability-and-acceptance).
