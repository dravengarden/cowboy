---
description: Canonical IndexedDB connection lease and owner-disposal pointers.
---

# Owned IndexedDB connections

Current contracts: [client resource and persistence lifetimes](../specs/domains/client-resource-lifetimes.md) and [client state synchronization](../specs/domains/client-state-sync.md). See [atomic outbox pointers](atomic-idb-outboxes.md) for the later transaction-delta slice.

[Archived original at 68fa6edae](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/owned-idb-connections.md).

## Authority and ordering

[req-rp93va](../specs/domains/client-resource-lifetimes.md#req-rp93va-indexeddb-connection-lease-is-held-through-native-terminal-evidence), [req-z9prpc](../specs/domains/client-resource-lifetimes.md#req-z9prpc-permanent-product-sign-out-seals-before-releasing-persistence), [req-6d3c5g](../specs/domains/client-state-sync.md#req-6d3c5g-indexeddb-failures-degrade-never-destroy). [IDB implementation](../components/state-sync-idb); [Historical browser acceptance/details](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/owned-idb-connections.md#authority-and-ordering).

## Bounded open results, honest cleanup

[req-rp93va](../specs/domains/client-resource-lifetimes.md#req-rp93va-indexeddb-connection-lease-is-held-through-native-terminal-evidence). [IDB implementation](../components/state-sync-idb); [Historical browser acceptance/details](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/owned-idb-connections.md#bounded-open-results-honest-cleanup).

## Compatibility and limits

[req-6d3c5a](../specs/domains/client-state-sync.md#req-6d3c5a-dataset-identity-binds-service-and-principal), [req-6d3c5g](../specs/domains/client-state-sync.md#req-6d3c5g-indexeddb-failures-degrade-never-destroy), [req-z9prpc](../specs/domains/client-resource-lifetimes.md#req-z9prpc-permanent-product-sign-out-seals-before-releasing-persistence). [IDB implementation](../components/state-sync-idb); [Historical browser acceptance/details](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/owned-idb-connections.md#compatibility-and-limits).

## Acceptance

[req-rp93va](../specs/domains/client-resource-lifetimes.md#req-rp93va-indexeddb-connection-lease-is-held-through-native-terminal-evidence), [req-2gefm1](../specs/domains/client-resource-lifetimes.md#req-2gefm1-outbox-observation-and-commit-are-one-owner-specific-delta-boundary), [req-z9prpc](../specs/domains/client-resource-lifetimes.md#req-z9prpc-permanent-product-sign-out-seals-before-releasing-persistence). [IDB implementation](../components/state-sync-idb); [Historical browser acceptance/details](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/owned-idb-connections.md#acceptance).
