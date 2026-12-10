---
description: Read before changing Provider usage observation, collector refresh admission, cached snapshots or usage recovery UI.
---

# Provider usage observations

### req-y20001: Collection distinct from cached reads

Account quota observations and ACP session context/cost telemetry are
different facts. Cached views neither run collectors nor rewrite observation
timestamps. A manual refresh returns promptly and shares one in-flight
collection per account; the Controller owns progress and publishes snapshot
changes to clients.

Source: `src/usage.rs`, `components/server-runtime/src/server/usage_api.rs`.

- Verified-by: `test:src/usage.rs::cached_views_neither_start_collectors_nor_rewrite_observations`
- Verified-by: `test:src/usage.rs::manual_refresh_returns_at_once_and_coalesces_one_collection`
- Verified-by: `test:src/usage.rs::detached_refresh_observer_still_publishes_and_reuses_its_result`

### req-y20002: Shared refresh admission survives failure and restart

All Service collector refresh entry points share the five-minute attempt
cooldown, including failures. With a persistent cache, reserve the attempt
before dispatch; unwritable reservation blocks collection, and a restart
must not reset the budget. An account removed from the current binding
list does not thereby erase admission history.

Source: `src/usage.rs`, `src/usage/limiter.rs`.

- Verified-by: `test:src/usage.rs::failed_collection_cannot_be_retried_through_other_entry_points`
- Verified-by: `test:src/usage.rs::unwritable_reservation_never_starts_a_collection`
- Verified-by: `test:src/usage.rs::claimed_attempt_survives_restart_and_blocks_every_refresh_path`
- Verified-by: `test:src/usage/limiter.rs::restart_and_lost_dispatch_keep_reservations_and_corrupt_journal_fails_closed`

### req-y20003: Preserve scope and freshness of usage observations

Transient collection failure retains the previous successful Service
value with its original observation time and stale/error metadata.
Authentication failure does not reuse Service cached limits. Named
native snapshots are keyed by owner/account and bound to the same login
scope; a superseded query cannot populate a new login. Persist successful
native observations only for their matching scope, not another account.

Source: `src/usage.rs`, `src/usage/native.rs`.

- Verified-by: `test:src/usage.rs::transient_failure_retains_last_good_provider_value`
- Verified-by: `test:src/usage.rs::authentication_failure_never_reuses_cached_limits`
- Verified-by: `test:src/usage/native.rs::a_successful_observation_survives_restart_only_for_its_login`
- Verified-by: `test:src/usage/native.rs::superseded_query_cannot_fill_a_new_login_and_failure_retains_only_its_own_snapshot`
- Verified-by: `test:src/usage/native.rs::cache_is_owner_and_account_scoped_and_attempts_are_coalesced`

### req-y20004: Usage UI recovery is read-only

About resume/reconnect retries the shared usage snapshot and executor
reads, not Provider collection. A failed read leaves the prior observation
with its age and stale presentation; it cannot revive an old refreshing
flag. Show active Controller progress or a future schedule only; overdue
time is delayed, missing time is unknown, and network failure is distinct
from collection failure.

Source: `web/src/usage/usageRecovery.ts`.

- Verified-by: `test:web/src/usageRecovery.test.ts::the header uses Controller progress or a future schedule, never a perpetual 0m`
- Verified-by: `test:web/src/usageRecovery.test.ts::a historical observation retains its age and data, not a stale refreshing flag`
- Verified-by: `test:web/src/usageRecovery.test.ts::About resumes by GETting the shared snapshot and executors, retains data on failure and clears on recovery`
