//! One durable admission budget for every Service-initiated quota collection.
//! A collector invocation is the unit: native CLIs own their internal HTTP.
//! Passive usage events and reads of cached observations never spend this budget.
use std::collections::{BTreeMap, BTreeSet};
use std::io::Write as _;
use std::path::PathBuf;
use std::sync::Arc;

use serde::{Deserialize, Serialize};

use crate::config::{Config, Handle, Scope, schema};

/// Consecutive failures retried quickly before the ordinary account interval
/// and exponential backoff resume. A transient failure (a Controller restart,
/// a Machine reconnecting, a Plugin generation switch) usually clears within a
/// minute; waiting ten minutes left cards stale and noisy. The Provider window
/// and start spacing still bound every retry.
pub const QUICK_RETRIES: u32 = 2;
const QUICK_RETRY_MS: i64 = 60_000;

/// How long a paced confirmed action keeps its Provider priority after the
/// moment it was told to come back: room for the client to resend.
const ACTION_PRIORITY_GRACE_MS: i64 = 30_000;

/// The latest a Machine may start a remote poll: its Plugin host reply bound.
pub const REMOTE_POLL_START_BOUND_MS: i64 = 45_000;

#[derive(Clone)]
pub struct Limiter {
    inner: Arc<parking_lot::Mutex<State>>,
    config: Handle,
    path: Option<PathBuf>,
}

struct State {
    durable: Durable,
    active: BTreeSet<String>,
    failed_closed: bool,
    /// Accounts whose latest attempt failed authentication. In memory only:
    /// after a restart the durable backoff simply runs its course.
    authentication_failed: BTreeSet<String>,
    /// Causally binds an in-memory native authentication failure to the exact
    /// `(machine_id, generation)` that failed so an unrelated Machine's login
    /// or an older generation cannot clear a newer failure. In memory only.
    native_auth_failure_scope: BTreeMap<String, (String, u64)>,
    /// A confirmed action (a reset) the Provider window refused: until the
    /// deadline, no poll and no other account's action may start for that
    /// Provider, so background polls of other accounts cannot starve a
    /// user's reset. In memory only; it lapses on its own.
    priority: BTreeMap<String, Priority>,
}

#[derive(Clone)]
struct Priority {
    account: String,
    until_ms: i64,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Durable {
    schema: u32,
    /// A missing journal may be an upgrade from a collector without this ledger.
    /// Wait out one window rather than assuming the previous process was idle.
    startup_after_ms: i64,
    providers: BTreeMap<String, Vec<i64>>,
    accounts: BTreeMap<String, Account>,
    #[serde(default)]
    provider_backoff: BTreeMap<String, Account>,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Account {
    last_attempt_ms: i64,
    next_allowed_ms: i64,
    failures: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Budget {
    pub last_attempt_ms: i64,
    pub next_allowed_ms: i64,
}

impl Budget {
    /// Cache scheduling is only a hint. Never persist the fail-closed sentinel
    /// there: a repaired ledger must be reachable again without editing caches.
    pub fn retry_at_ms(self, now: i64) -> i64 {
        if self.next_allowed_ms == i64::MAX {
            now.saturating_add(60_000)
        } else {
            self.next_allowed_ms
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    Success,
    /// A reserved start that sent nothing; keep its charge, change no backoff.
    Unused,
    Failure,
    /// The Provider rate-limited the query: never retry quickly.
    Throttled,
    Authentication,
    LocalFailure,
}

pub struct Permit {
    limiter: Limiter,
    provider: String,
    account: String,
    finished: bool,
}

impl Limiter {
    pub fn new(path: Option<PathBuf>) -> Self {
        let now = super::now_ms();
        let mut failed_closed = false;
        let durable = match path.as_ref().map(std::fs::read) {
            Some(Ok(bytes)) => serde_json::from_slice::<Durable>(&bytes)
                .ok()
                .filter(|value| {
                    value.schema == 1
                        && value.startup_after_ms >= 0
                        && value.providers.values().all(|times| {
                            times.iter().all(|time| *time >= 0)
                                && times.windows(2).all(|pair| pair[0] <= pair[1])
                        })
                        && value
                            .accounts
                            .values()
                            .chain(value.provider_backoff.values())
                            .all(|entry| {
                                entry.last_attempt_ms >= 0
                                    && entry.next_allowed_ms >= entry.last_attempt_ms
                            })
                })
                .unwrap_or_else(|| {
                    failed_closed = true;
                    tracing::error!(
                        "invalid usage admission ledger; new quota queries are stopped"
                    );
                    empty(now)
                }),
            Some(Err(error)) if error.kind() != std::io::ErrorKind::NotFound => {
                failed_closed = true;
                tracing::error!(%error, "unreadable usage admission ledger; new quota queries are stopped");
                empty(now)
            }
            _ => empty(if path.is_some() { now + 300_000 } else { 0 }),
        };
        let this = Self {
            inner: Arc::new(parking_lot::Mutex::new(State {
                durable,
                active: BTreeSet::new(),
                failed_closed,
                authentication_failed: BTreeSet::new(),
                native_auth_failure_scope: BTreeMap::new(),
                priority: BTreeMap::new(),
            })),
            config: Handle::new(Config::defaults(Scope::Service)),
            path,
        };
        // Persist the initial quiet window, so repeated restarts cannot skip it.
        let mut state = this.inner.lock();
        if !state.failed_closed && !this.save(&state.durable) {
            state.failed_closed = true;
        }
        drop(state);
        this
    }

    #[must_use]
    pub fn with_config(mut self, config: Handle) -> Self {
        self.config = config;
        self
    }

    pub fn account_key(owner: &str, account: &str) -> String {
        serde_json::to_string(&[owner, account]).expect("string tuple")
    }

    /// The configured minimum interval between one account's collections.
    #[must_use]
    pub fn account_interval_ms(&self) -> i64 {
        super::duration_ms(self.config.get(&schema::USAGE_ACCOUNT_INTERVAL))
    }

    pub fn view(&self, provider: &str, account: &str, now: i64) -> Budget {
        let config = self.config.current();
        Self::budget(
            &config,
            &self.inner.lock(),
            provider,
            account,
            now,
            (true, 1),
        )
    }

    fn budget(
        config: &Config,
        state: &State,
        provider: &str,
        account: &str,
        now: i64,
        (polling, charged): (bool, usize),
    ) -> Budget {
        let window = super::duration_ms(config.get(&schema::USAGE_PROVIDER_WINDOW));
        let count = config.get(&schema::USAGE_REQUESTS_PER_WINDOW);
        let spacing = (window + count - 1) / count;
        let slot = state.durable.accounts.get(account);
        let mut next = slot
            .map_or(0, |slot| {
                // A quick retry is due by its own deadline, not the interval.
                if polling && (1..=QUICK_RETRIES).contains(&slot.failures) {
                    slot.next_allowed_ms
                } else if polling {
                    slot.next_allowed_ms
                        .max(slot.last_attempt_ms.saturating_add(super::duration_ms(
                            config.get(&schema::USAGE_ACCOUNT_INTERVAL),
                        )))
                } else if slot.failures > 0 {
                    slot.next_allowed_ms
                } else {
                    0
                }
            })
            .max(state.durable.startup_after_ms);
        if let Some(backoff) = state.durable.provider_backoff.get(provider) {
            next = next.max(backoff.next_allowed_ms);
        }
        if let Some(attempts) = state.durable.providers.get(provider) {
            if let Some(last) = attempts.last() {
                next = next.max(last.saturating_add(spacing));
            }
            let mut recent: Vec<i64> = attempts
                .iter()
                .copied()
                .filter(|time| time.saturating_add(window) > now)
                .collect();
            recent.sort_unstable();
            // `charged` more starts fit once enough recent ones left the window.
            let capacity = usize::try_from(count).unwrap_or(1);
            let excess = (recent.len() + charged.max(1)).saturating_sub(capacity);
            if excess > recent.len() {
                next = i64::MAX;
            } else if excess > 0 {
                next = next.max(recent[excess - 1].saturating_add(window));
            }
        }
        if let Some(priority) = state.priority.get(provider)
            && priority.until_ms > now
            && (polling || priority.account != account)
        {
            next = next.max(priority.until_ms);
        }
        if state.failed_closed {
            next = i64::MAX;
        } else if state.active.contains(provider) {
            next = next.max(now.saturating_add(1_000));
        }
        Budget {
            last_attempt_ms: slot.map_or(0, |slot| slot.last_attempt_ms),
            next_allowed_ms: next,
        }
    }

    /// Charges failed and cancelled attempts too. Persist before dispatch.
    pub fn start(&self, provider: &str, account: &str, now: i64) -> Result<Permit, Budget> {
        self.start_with(provider, account, now, true, 1, (now, None))
    }

    /// [`Self::start`] for a poll a Machine runs at an unknown time no later
    /// than `latest_start_ms` (its reply bound): the start is recorded there,
    /// so the Provider spacing holds against the remote start.
    pub fn start_bounded(
        &self,
        provider: &str,
        account: &str,
        now: i64,
        latest_start_ms: i64,
    ) -> Result<Permit, Budget> {
        self.start_with(
            provider,
            account,
            now,
            true,
            1,
            (latest_start_ms.max(now), None),
        )
    }

    /// A confirmed usage action (a reset) is a user write, not a poll. It
    /// shares the Provider window, spacing, failure backoff and single active
    /// collector, but not the account polling interval a preceding refresh
    /// just started. It still delays that account's next poll.
    pub fn start_action(&self, provider: &str, account: &str, now: i64) -> Result<Permit, Budget> {
        self.start_with(provider, account, now, false, 1, (now, None))
    }

    /// The configured minimum time between two starts of one Provider.
    pub fn spacing_ms(&self) -> i64 {
        let config = self.config.current();
        let window = super::duration_ms(config.get(&schema::USAGE_PROVIDER_WINDOW));
        let count = config.get(&schema::USAGE_REQUESTS_PER_WINDOW).max(1);
        (window + count - 1) / count
    }

    /// Whether the configured Provider window can ever hold `starts` starts.
    pub fn holds(&self, starts: usize) -> bool {
        usize::try_from(self.config.get(&schema::USAGE_REQUESTS_PER_WINDOW))
            .is_ok_and(|count| count >= starts)
    }

    /// [`Self::start_action`] for an action that runs `starts` collector
    /// invocations (a named reset reads the account's identity, then spends):
    /// the Provider window must hold all of them, and they are charged at
    /// properly spaced slots `now, now + spacing, ...`; the caller must not run
    /// invocation `i` before `now + i * spacing`.
    pub fn start_action_counted(
        &self,
        provider: &str,
        account: &str,
        now: i64,
        starts: usize,
    ) -> Result<Permit, Budget> {
        self.start_with(provider, account, now, false, starts.max(1), (now, None))
    }

    /// [`Self::start_action_counted`] for an action whose starts happen on a
    /// Machine at an unknown time no later than `latest_start_ms` (a dispatch
    /// expiry): the starts are recorded from that bound, so the Provider's
    /// spacing holds against the remote starts whenever they ran, and even
    /// if the reply is lost. The slots are `spacing_ms` apart: the spacing the
    /// caller derived its bound and dispatch from (one config snapshot).
    pub fn start_action_bounded(
        &self,
        provider: &str,
        account: &str,
        now: i64,
        starts: usize,
        (latest_start_ms, spacing_ms): (i64, i64),
    ) -> Result<Permit, Budget> {
        self.start_with(
            provider,
            account,
            now,
            false,
            starts.max(1),
            (latest_start_ms.max(now), Some(spacing_ms)),
        )
    }

    fn start_with(
        &self,
        provider: &str,
        account: &str,
        now: i64,
        polling: bool,
        charged: usize,
        (recorded_from, spacing): (i64, Option<i64>),
    ) -> Result<Permit, Budget> {
        let mut state = self.inner.lock();
        // One config snapshot for the budget, window, capacity and spacing.
        let config = self.config.current();
        let budget = Self::budget(&config, &state, provider, account, now, (polling, charged));
        if now < budget.next_allowed_ms {
            if !polling && !state.failed_closed && budget.next_allowed_ms != i64::MAX {
                Self::claim_priority(&mut state, provider, account, now, budget.next_allowed_ms);
            }
            return Err(budget);
        }
        let window = super::duration_ms(config.get(&schema::USAGE_PROVIDER_WINDOW));
        let count = config.get(&schema::USAGE_REQUESTS_PER_WINDOW);
        let capacity = usize::try_from(count).unwrap_or(1);
        let recent = state.durable.providers.get(provider).map_or(0, |starts| {
            starts
                .iter()
                .filter(|time| time.saturating_add(window) > now)
                .count()
        });
        if recent + charged > capacity {
            return Err(Budget {
                next_allowed_ms: now.saturating_add(window),
                ..budget
            });
        }
        let mut next = state.durable.clone();
        let starts = next.providers.entry(provider.into()).or_default();
        // Retain the maximum configurable window, including across live edits.
        starts.retain(|time| time.saturating_add(3_600_000) > now);
        let spacing = spacing.unwrap_or_else(|| {
            let count = count.max(1);
            (window + count - 1) / count
        });
        starts.extend((0..charged).map(|slot| {
            recorded_from.saturating_add(spacing.saturating_mul(i64::try_from(slot).unwrap_or(0)))
        }));
        let slot = next.accounts.entry(account.into()).or_default();
        slot.last_attempt_ms = now;
        slot.next_allowed_ms = slot
            .next_allowed_ms
            .max(now.saturating_add(super::duration_ms(
                self.config.get(&schema::USAGE_ACCOUNT_INTERVAL),
            )));
        if !self.save(&next) {
            state.failed_closed = true;
            return Err(Budget {
                next_allowed_ms: i64::MAX,
                ..budget
            });
        }
        state.durable = next;
        state.active.insert(provider.into());
        if state
            .priority
            .get(provider)
            .is_some_and(|priority| priority.account == account)
        {
            state.priority.remove(provider);
        }
        Ok(Permit {
            limiter: self.clone(),
            provider: provider.into(),
            account: account.into(),
            finished: false,
        })
    }

    /// Release this account's hold of the Provider, if it holds it: an
    /// action that will not resend at the named time (a scheduled reset
    /// facing a long account backoff) must not keep other accounts waiting.
    pub fn release_priority(&self, provider: &str, account: &str) {
        let mut state = self.inner.lock();
        if state
            .priority
            .get(provider)
            .is_some_and(|priority| priority.account == account)
        {
            state.priority.remove(provider);
        }
    }

    /// Hold the Provider for a refused confirmed action until a little after
    /// it may start, unless another account's action already holds it.
    fn claim_priority(state: &mut State, provider: &str, account: &str, now: i64, retry_at: i64) {
        let until_ms = retry_at.saturating_add(ACTION_PRIORITY_GRACE_MS);
        match state.priority.get_mut(provider) {
            Some(held) if held.until_ms > now && held.account != account => {}
            Some(held) if held.until_ms > now => held.until_ms = held.until_ms.max(until_ms),
            _ => {
                state.priority.insert(
                    provider.into(),
                    Priority {
                        account: account.into(),
                        until_ms,
                    },
                );
            }
        }
    }

    fn finish(&self, provider: &str, account: &str, outcome: Outcome, now: i64) {
        let mut state = self.inner.lock();
        let interval = super::duration_ms(self.config.get(&schema::USAGE_ACCOUNT_INTERVAL));
        let max_backoff =
            super::duration_ms(self.config.get(&schema::USAGE_FAILURE_BACKOFF_MAX)).max(interval);
        if outcome == Outcome::Authentication {
            state.authentication_failed.insert(account.into());
        } else if outcome != Outcome::Unused {
            state.authentication_failed.remove(account);
        }
        let slot = state.durable.accounts.entry(account.into()).or_default();
        match outcome {
            Outcome::Success => slot.failures = 0,
            Outcome::Unused => {}
            Outcome::Failure
            | Outcome::Throttled
            | Outcome::Authentication
            | Outcome::LocalFailure => {
                slot.failures = slot.failures.saturating_add(1);
                if outcome == Outcome::Throttled {
                    slot.failures = slot.failures.max(QUICK_RETRIES + 1);
                }
                if outcome != Outcome::Authentication && slot.failures <= QUICK_RETRIES {
                    // Replace the start's interval reservation: the outcome is
                    // now known, and the retry is bounded by Provider pacing.
                    slot.next_allowed_ms = now
                        .saturating_add(QUICK_RETRY_MS.saturating_mul(i64::from(slot.failures)))
                        .max(slot.last_attempt_ms);
                } else {
                    let backoff = if outcome == Outcome::Authentication {
                        max_backoff
                    } else {
                        interval
                            .saturating_mul(1_i64 << (slot.failures - QUICK_RETRIES).min(10))
                            .min(max_backoff)
                    };
                    slot.next_allowed_ms = slot.next_allowed_ms.max(now.saturating_add(backoff));
                }
            }
        }
        // A Provider outage/rate-limit must not immediately switch accounts.
        // Authentication failures are account-specific.
        let backoff = state
            .durable
            .provider_backoff
            .entry(provider.into())
            .or_default();
        match outcome {
            Outcome::Success => backoff.failures = 0,
            Outcome::Failure | Outcome::Throttled => {
                backoff.failures = backoff.failures.saturating_add(1);
                if outcome == Outcome::Throttled {
                    backoff.failures = backoff.failures.max(QUICK_RETRIES + 1);
                }
                // Quick retries stay inside the Provider window and spacing;
                // a Provider-wide pause starts once they are exhausted.
                if backoff.failures > QUICK_RETRIES {
                    let window =
                        super::duration_ms(self.config.get(&schema::USAGE_PROVIDER_WINDOW));
                    backoff.next_allowed_ms = now.saturating_add(
                        window
                            .saturating_mul(1_i64 << (backoff.failures - QUICK_RETRIES).min(10))
                            .min(max_backoff),
                    );
                }
            }
            Outcome::Authentication | Outcome::LocalFailure | Outcome::Unused => {}
        }
        if !self.save(&state.durable) {
            state.failed_closed = true;
        }
        state.active.remove(provider);
    }

    /// Consecutive failed attempts of `account` since its last success.
    pub fn account_failures(&self, account: &str) -> u32 {
        self.inner
            .lock()
            .durable
            .accounts
            .get(account)
            .map_or(0, |slot| slot.failures)
    }

    /// New credentials supersede an authentication failure: drop that
    /// account's failure backoff so its next poll may run once the ordinary
    /// account interval, Provider window and spacing allow. Each release needs
    /// a fresh failure, so repeated credential changes cannot bypass the budget.
    pub fn credentials_changed(&self, account: &str) -> bool {
        self.release_native_login_backoff(account, false)
    }

    /// Record the exact `(machine_id, generation)` that produced a native
    /// authentication failure so backoff release stays causally scoped (M5).
    pub fn note_native_auth_failure_scope(&self, account: &str, machine: &str, generation: u64) {
        if generation > 0 && !machine.is_empty() {
            self.inner
                .lock()
                .native_auth_failure_scope
                .insert(account.to_owned(), (machine.to_owned(), generation));
        }
    }

    /// Release an account's usage failure backoff when new credentials commit:
    /// succeeds if an in-process authentication failure was observed OR the
    /// caller proves a durable native login renewal observation was just
    /// superseded in SQL (surviving Controller restarts).
    pub fn release_native_login_backoff(
        &self,
        account: &str,
        durable_auth_renewal_superseded: bool,
    ) -> bool {
        self.release_native_login_backoff_for_machine(
            account,
            None,
            0,
            durable_auth_renewal_superseded,
        )
    }

    /// Machine- and generation-scoped backoff release for native login
    /// finalization: refuses to clear an in-memory authentication failure
    /// observed on another Machine or at an equal/newer generation.
    pub fn release_native_login_backoff_for_machine(
        &self,
        account: &str,
        machine: Option<&str>,
        new_generation: u64,
        durable_auth_renewal_superseded: bool,
    ) -> bool {
        let mut state = self.inner.lock();
        if let (Some(target_machine), Some((failed_machine, failed_gen))) = (
            machine,
            state.native_auth_failure_scope.get(account).cloned(),
        ) && (failed_machine != target_machine || failed_gen >= new_generation)
        {
            return false;
        }
        let had_in_memory = state.authentication_failed.remove(account);
        state.native_auth_failure_scope.remove(account);
        if state.failed_closed || (!had_in_memory && !durable_auth_renewal_superseded) {
            return false;
        }
        let interval = super::duration_ms(self.config.get(&schema::USAGE_ACCOUNT_INTERVAL));
        let mut next = state.durable.clone();
        let Some(slot) = next.accounts.get_mut(account) else {
            return false;
        };
        if !had_in_memory && slot.failures == 0 {
            return false;
        }
        slot.failures = 0;
        slot.next_allowed_ms = slot.last_attempt_ms.saturating_add(interval);
        if !self.save(&next) {
            state.failed_closed = true;
            return false;
        }
        state.durable = next;
        true
    }

    fn save(&self, value: &Durable) -> bool {
        let Some(path) = &self.path else { return true };
        let result = (|| -> std::io::Result<()> {
            use std::os::unix::fs::OpenOptionsExt as _;
            let tmp = path.with_extension("json.tmp");
            let mut file = std::fs::OpenOptions::new()
                .write(true)
                .create(true)
                .truncate(true)
                .mode(0o600)
                .open(&tmp)?;
            file.write_all(&serde_json::to_vec(value)?)?;
            file.sync_all()?;
            std::fs::rename(tmp, path)?;
            std::fs::File::open(path.parent().unwrap_or(std::path::Path::new(".")))?.sync_all()
        })();
        if let Err(error) = result {
            tracing::error!(%error, "usage admission ledger failed; new quota queries are stopped");
            false
        } else {
            true
        }
    }
}

fn empty(startup_after_ms: i64) -> Durable {
    Durable {
        schema: 1,
        startup_after_ms,
        providers: BTreeMap::new(),
        accounts: BTreeMap::new(),
        provider_backoff: BTreeMap::new(),
    }
}

impl Permit {
    pub fn finish(mut self, outcome: Outcome, now: i64) {
        self.limiter
            .finish(&self.provider, &self.account, outcome, now);
        self.finished = true;
    }
}

impl Drop for Permit {
    fn drop(&mut self) {
        if !self.finished {
            self.limiter.finish(
                &self.provider,
                &self.account,
                Outcome::Failure,
                super::now_ms(),
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A remote action recorded from its latest possible start keeps the
    /// Provider spacing against it whenever the Machine actually ran it.
    #[test]
    fn a_remote_poll_paces_from_its_reply_bound() {
        let limiter = Limiter::new(None);
        let spacing = limiter.spacing_ms();
        let permit = limiter
            .start_bounded("openai", "a", 1_000, 1_000 + REMOTE_POLL_START_BOUND_MS)
            .unwrap();
        permit.finish(Outcome::Success, 2_000);
        assert_eq!(
            limiter.view("openai", "other", 2_000).next_allowed_ms,
            1_000 + REMOTE_POLL_START_BOUND_MS + spacing
        );
    }

    #[test]
    fn a_bounded_action_paces_from_its_latest_possible_start() {
        let limiter = Limiter::new(None);
        let spacing = limiter.spacing_ms();
        let permit = limiter
            .start_action_bounded("openai", "a", 1_000, 1, (31_000, spacing))
            .unwrap();
        permit.finish(Outcome::Success, 2_000);
        assert_eq!(
            limiter.view("openai", "other", 2_000).next_allowed_ms,
            31_000 + spacing,
            "spacing counts from the dispatch expiry"
        );
    }

    /// A multi-start bounded action records its slots with the spacing the
    /// caller dispatched, not a later config read.
    #[test]
    fn a_bounded_action_records_slots_with_the_dispatched_spacing() {
        let limiter = Limiter::new(None);
        let spacing = limiter.spacing_ms();
        let permit = limiter
            .start_action_bounded("openai", "a", 1_000, 2, (31_000, spacing + 7))
            .unwrap();
        permit.finish(Outcome::Success, 2_000);
        assert_eq!(
            limiter.view("openai", "other", 2_000).next_allowed_ms,
            31_000 + spacing + 7 + spacing
        );
    }

    #[test]
    fn a_counted_action_charges_every_collector_start() {
        let limiter = Limiter::new(None);
        // Both starts of a named reset fit only in an empty window.
        limiter
            .start("anthropic", "service", 1_000)
            .unwrap_or_else(|_| panic!("first start"))
            .finish(Outcome::Success, 1_000);
        assert!(
            limiter
                .start_action_counted("anthropic", "named", 400_000, 2)
                .is_ok()
        );
        let limiter = Limiter::new(None);
        limiter
            .start("anthropic", "service", 1_000)
            .unwrap_or_else(|_| panic!("first start"))
            .finish(Outcome::Success, 1_000);
        assert!(
            limiter
                .start_action_counted("anthropic", "named", 70_000, 2)
                .is_err(),
            "a second and third start do not fit a two-start window"
        );
        let counted = Limiter::new(None);
        counted
            .start_action_counted("anthropic", "named", 1_000, 2)
            .unwrap_or_else(|_| panic!("counted"))
            .finish(Outcome::Success, 1_000);
        assert!(counted.start("anthropic", "service", 70_000).is_err());
        // The second start is a properly spaced slot, not a duplicate stamp.
        assert_eq!(counted.spacing_ms(), 60_000);
        assert!(counted.holds(2));
        assert!(!counted.holds(3));
        assert!(counted.start("anthropic", "service", 120_000).is_err());
    }

    /// Background polls of other accounts cannot starve a confirmed reset:
    /// a paced refusal names when both starts fit and holds the Provider
    /// against every other start until the reset's account comes back.
    #[test]
    fn a_paced_action_holds_the_provider_until_it_starts() {
        let limiter = Limiter::new(None);
        limiter
            .start("anthropic", "poller", 1_000)
            .unwrap_or_else(|_| panic!("poll"))
            .finish(Outcome::Success, 2_000);
        let window = limiter.spacing_ms() * 2;
        let refused = limiter
            .start_action_counted("anthropic", "reset", 70_000, 2)
            .err()
            .expect("one recent start leaves no room for two");
        assert_eq!(refused.next_allowed_ms, 1_000 + window, "exact retry time");
        // Another account's poll, though spaced and in the window, now waits.
        assert!(limiter.start("anthropic", "other", 90_000).is_err());
        assert!(
            limiter
                .start_action("anthropic", "other-reset", 90_000)
                .is_err()
        );
        assert!(
            limiter.view("anthropic", "other", 90_000).next_allowed_ms > 1_000 + window,
            "polls are held past the reset's slot"
        );
        let permit = limiter
            .start_action_counted("anthropic", "reset", 1_000 + window, 2)
            .unwrap_or_else(|_| panic!("the held reset starts when the window has room"));
        permit.finish(Outcome::Success, 1_000 + window);
        // The hold ends with the reset's start; ordinary pacing resumes.
        let after = limiter
            .view("anthropic", "other", 1_000 + window)
            .next_allowed_ms;
        assert_eq!(after, 1_000 + window + limiter.spacing_ms() * 2);
    }

    #[test]
    fn an_unclaimed_hold_lapses() {
        let limiter = Limiter::new(None);
        limiter
            .start("anthropic", "poller", 1_000)
            .unwrap_or_else(|_| panic!("poll"))
            .finish(Outcome::Success, 2_000);
        let retry = limiter
            .start_action_counted("anthropic", "reset", 70_000, 2)
            .err()
            .expect("paced")
            .next_allowed_ms;
        let lapsed = retry + ACTION_PRIORITY_GRACE_MS;
        assert!(limiter.start("anthropic", "other", lapsed - 1).is_err());
        assert!(limiter.start("anthropic", "other", lapsed).is_ok());
    }

    #[test]
    fn a_released_hold_frees_the_provider_at_once() {
        let limiter = Limiter::new(None);
        limiter
            .start("anthropic", "poller", 1_000)
            .unwrap_or_else(|_| panic!("poll"))
            .finish(Outcome::Success, 2_000);
        let retry = limiter
            .start_action_counted("anthropic", "reset", 70_000, 2)
            .err()
            .expect("paced")
            .next_allowed_ms;
        // Another account's release changes nothing.
        limiter.release_priority("anthropic", "other");
        assert!(limiter.start("anthropic", "other", retry).is_err());
        limiter.release_priority("anthropic", "reset");
        assert!(limiter.start("anthropic", "other", retry).is_ok());
    }

    #[test]
    fn disabled_plugin_configuration_requires_exact_unique_identifiers() {
        for text in [
            "['gemini', 'gemini']",
            "['*']",
            "['Gemini']",
            "['a/b']",
            "['']",
        ] {
            let report = crate::config::check_text(
                Scope::Service,
                &format!("schema = 1\n[plugins]\ndisabled = {text}\n"),
                None,
            );
            assert!(!report.is_valid(), "{text}");
        }
        // The retired Gemini identity remains a valid disabled entry, so an
        // existing Service configuration keeps loading after its removal.
        let report = crate::config::check_text(
            Scope::Service,
            "schema = 1\n[plugins]\ndisabled = ['gemini']\n",
            None,
        );
        assert!(report.is_valid());
    }

    #[test]
    fn rolling_budget_staggers_accounts_and_provider_budgets_are_independent() {
        let limiter = Limiter::new(None);
        let first = limiter
            .start("anthropic", "lynx", 1000)
            .unwrap_or_else(|_| panic!("first"));
        assert!(limiter.start("anthropic", "otter", 61_000).is_err()); // still active
        limiter
            .start("openai", "pika", 1000)
            .unwrap_or_else(|_| panic!("independent"))
            .finish(Outcome::Success, 1000);
        first.finish(Outcome::Success, 1000);
        assert!(limiter.start("anthropic", "otter", 60_999).is_err());
        limiter
            .start("anthropic", "otter", 61_000)
            .unwrap_or_else(|_| panic!("stagger"))
            .finish(Outcome::Success, 61_000);
        assert!(limiter.start("anthropic", "third", 120_999).is_err());
        limiter
            .start("anthropic", "third", 121_000)
            .unwrap_or_else(|_| panic!("window"))
            .finish(Outcome::Success, 121_000);
        assert!(limiter.start("anthropic", "lynx", 300_999).is_err());
        limiter
            .start("anthropic", "lynx", 301_000)
            .unwrap_or_else(|_| panic!("account"))
            .finish(Outcome::Success, 301_000);
    }

    #[test]
    fn failure_backoff_applies_across_accounts_and_does_not_exceed_configured_max() {
        let limiter = Limiter::new(None);
        let fail = |now: i64| {
            limiter
                .start("anthropic", "lynx", now)
                .unwrap_or_else(|_| panic!("start at {now}"))
                .finish(Outcome::Failure, now);
        };
        // Two quick retries, one and then two minutes later, inside the
        // Provider spacing and without a Provider-wide pause.
        fail(1000);
        assert_eq!(
            limiter.view("anthropic", "lynx", 1000).next_allowed_ms,
            61_000
        );
        assert_eq!(
            limiter.view("anthropic", "otter", 1000).next_allowed_ms,
            61_000
        );
        assert_eq!(limiter.account_failures("lynx"), 1);
        fail(61_000);
        assert_eq!(
            limiter.view("anthropic", "lynx", 61_000).next_allowed_ms,
            181_000
        );
        // The third failure exhausts the retries: the account interval doubles
        // and other accounts of the Provider pause too.
        fail(181_000);
        assert_eq!(
            limiter.view("anthropic", "lynx", 181_000).next_allowed_ms,
            781_000
        );
        assert_eq!(
            limiter.view("anthropic", "otter", 181_000).next_allowed_ms,
            421_000
        );
        assert_eq!(limiter.account_failures("lynx"), 3);
        for index in 0..12 {
            let now = limiter.view("anthropic", "lynx", 1000).next_allowed_ms;
            limiter
                .start("anthropic", "lynx", now)
                .unwrap_or_else(|_| panic!("{index}"))
                .finish(Outcome::Failure, now);
            assert!(limiter.view("anthropic", "lynx", now).next_allowed_ms <= now + 3_600_000);
        }
        let now = limiter.view("anthropic", "lynx", 1000).next_allowed_ms;
        limiter
            .start("anthropic", "lynx", now)
            .unwrap_or_else(|_| panic!("recover"))
            .finish(Outcome::Success, now);
        assert_eq!(limiter.account_failures("lynx"), 0);
    }

    #[test]
    fn new_credentials_release_only_an_authentication_backoff_once() {
        let limiter = Limiter::new(None);
        assert!(!limiter.credentials_changed("lynx"));
        limiter
            .start("anthropic", "lynx", 1000)
            .unwrap_or_else(|_| panic!("start"))
            .finish(Outcome::Authentication, 2000);
        assert_eq!(
            limiter.view("anthropic", "lynx", 2000).next_allowed_ms,
            3_602_000
        );
        assert!(limiter.credentials_changed("lynx"));
        // The account interval and Provider spacing still apply.
        assert_eq!(
            limiter.view("anthropic", "lynx", 2000).next_allowed_ms,
            301_000
        );
        assert!(!limiter.credentials_changed("lynx"));
        limiter
            .start("anthropic", "lynx", 301_000)
            .unwrap_or_else(|_| panic!("restart"))
            .finish(Outcome::Failure, 302_000);
        assert!(!limiter.credentials_changed("lynx"));
    }

    #[test]
    fn durable_native_renewal_releases_auth_backoff_after_restart() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = dir.path().join("usage-limiter.json");
        let start;
        {
            let limiter = Limiter::new(Some(ledger.clone()));
            start = limiter.view("anthropic", "lark", 1_000).next_allowed_ms;
            limiter
                .start("anthropic", "lark", start)
                .unwrap_or_else(|_| panic!("start"))
                .finish(Outcome::Authentication, start + 1_000);
            assert_eq!(
                limiter
                    .view("anthropic", "lark", start + 1_000)
                    .next_allowed_ms,
                start + 3_601_000
            );
        }
        // Simulate Controller restart: in-memory `authentication_failed` is empty,
        // so plain `credentials_changed` returns false, while superseding a durable
        // renewal row releases the persisted failure backoff once.
        let restarted = Limiter::new(Some(ledger));
        assert!(!restarted.credentials_changed("lark"));
        assert!(restarted.release_native_login_backoff("lark", true));
        assert_eq!(
            restarted
                .view("anthropic", "lark", start + 1_000)
                .next_allowed_ms,
            start + 300_000
        );
        // Once failures are reset to 0, a repeat call without new failures is a no-op.
        assert!(!restarted.release_native_login_backoff("lark", true));
    }

    #[test]
    fn a_rate_limited_query_skips_quick_retries() {
        let limiter = Limiter::new(None);
        limiter
            .start("openai", "pika", 1000)
            .unwrap_or_else(|_| panic!("start"))
            .finish(Outcome::Throttled, 1000);
        assert_eq!(limiter.account_failures("pika"), QUICK_RETRIES + 1);
        assert_eq!(
            limiter.view("openai", "pika", 1000).next_allowed_ms,
            601_000
        );
        assert_eq!(
            limiter.view("openai", "other", 1000).next_allowed_ms,
            241_000
        );
    }

    #[test]
    fn local_failure_backs_off_only_its_account() {
        let limiter = Limiter::new(None);
        limiter
            .start("anthropic", "offline", 1000)
            .unwrap_or_else(|_| panic!("start"))
            .finish(Outcome::LocalFailure, 2000);
        assert_eq!(
            limiter.view("anthropic", "offline", 2000).next_allowed_ms,
            62_000
        );
        limiter
            .start("anthropic", "online", 61_000)
            .unwrap_or_else(|_| panic!("other account"))
            .finish(Outcome::Success, 61_000);
    }

    #[test]
    fn restart_and_lost_dispatch_keep_reservations_and_corrupt_journal_fails_closed() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("limits.json");
        let limiter = Limiter::new(Some(path.clone()));
        let now = limiter.view("anthropic", "otter", 0).next_allowed_ms;
        let permit = limiter
            .start("anthropic", "otter", now)
            .unwrap_or_else(|_| panic!("start"));
        let restarted = Limiter::new(Some(path.clone()));
        assert!(restarted.start("anthropic", "otter", now + 1).is_err());
        assert!(restarted.start("anthropic", "lynx", now + 59_999).is_err());
        permit.finish(Outcome::Authentication, now);
        assert_eq!(
            Limiter::new(Some(path.clone()))
                .view("anthropic", "otter", now)
                .next_allowed_ms,
            now + 3_600_000
        );
        std::fs::write(&path, b"broken").unwrap();
        let broken = Limiter::new(Some(path.clone()));
        assert_eq!(
            broken
                .start("openai", "pika", now)
                .err()
                .unwrap()
                .next_allowed_ms,
            i64::MAX
        );
        assert_eq!(std::fs::read(path).unwrap(), b"broken");
    }

    #[test]
    fn write_failure_never_dispatches_and_cancellation_keeps_budget() {
        let limiter = Limiter::new(None);
        let now = super::super::now_ms();
        drop(
            limiter
                .start("anthropic", "otter", now)
                .unwrap_or_else(|_| panic!("start")),
        );
        // A dropped permit is charged as a failure: its quick retry waits.
        assert!(limiter.view("anthropic", "otter", now).next_allowed_ms >= now + 60_000);
        assert_eq!(limiter.account_failures("otter"), 1);
        let root = tempfile::tempdir().unwrap();
        let broken = Limiter::new(Some(root.path().join("missing").join("limits.json")));
        assert!(broken.start("anthropic", "otter", i64::MAX - 1).is_err());
    }

    #[test]
    fn concurrent_requests_charge_once_and_live_config_cannot_reset_existing_history() {
        let limiter = Limiter::new(None);
        let barrier = Arc::new(std::sync::Barrier::new(16));
        let results = std::thread::scope(|scope| {
            (0..16)
                .map(|index| {
                    let limiter = limiter.clone();
                    let barrier = barrier.clone();
                    scope.spawn(move || {
                        barrier.wait();
                        limiter.start("anthropic", &format!("account-{index}"), 1000)
                    })
                })
                .collect::<Vec<_>>()
                .into_iter()
                .map(|thread| thread.join().unwrap())
                .collect::<Vec<_>>()
        });
        assert_eq!(results.iter().filter(|result| result.is_ok()).count(), 1);
        for permit in results.into_iter().flatten() {
            permit.finish(Outcome::Success, 1000);
        }
        let report = crate::config::check_text(
            Scope::Service,
            "schema = 1\n[usage]\nrequests_per_window = 1\nprovider_window = '4m'\n",
            None,
        );
        assert!(report.is_valid(), "{}", report.render_text());
        limiter.config.reload(&report).unwrap();
        assert_eq!(
            limiter.view("anthropic", "new", 1000).next_allowed_ms,
            241_000
        );
    }

    #[test]
    fn confirmed_actions_share_provider_pacing_but_not_the_polling_interval() {
        let limiter = Limiter::new(None);
        limiter
            .start("anthropic", "lynx", 1000)
            .unwrap()
            .finish(Outcome::Success, 2000);
        // One minute spacing applies to every Provider start, including a reset.
        assert!(limiter.start_action("anthropic", "lynx", 30_000).is_err());
        let permit = limiter.start_action("anthropic", "lynx", 61_000).unwrap();
        // Still a single active request per Provider.
        assert!(limiter.start_action("anthropic", "mink", 122_000).is_err());
        permit.finish(Outcome::Success, 62_000);
        // The action delays the account's next poll; it does not reset it.
        assert!(limiter.view("anthropic", "lynx", 62_000).next_allowed_ms >= 361_000);
        // Two starts per window still hold across polls and actions.
        assert!(limiter.start_action("anthropic", "mink", 100_000).is_err());
        assert!(limiter.start_action("anthropic", "mink", 121_000).is_ok());
    }
}
