//! Allowlisted request evidence for the Controller shadow collector.
use std::collections::VecDeque;
use std::sync::{Arc, OnceLock, Weak};

use chrono::{Local, TimeZone as _};
use parking_lot::Mutex;
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};

use super::{Attempt, Observations, WorkerArgs};
use crate::runtime_wire::RuntimeEvent;
use crate::store::cache_events::{Attempt as Evidence, UPDATE};
use crate::worker::Shared;

struct Boundary {
    turn: String,
    start: i64,
    end: Option<i64>,
    effort: Option<String>,
}

static WORKER: OnceLock<Weak<Shared>> = OnceLock::new();
static TURNS: Mutex<VecDeque<Boundary>> = Mutex::new(VecDeque::new());

pub(in crate::worker) fn attach(shared: &Arc<Shared>) {
    let _ = WORKER.set(Arc::downgrade(shared));
}

pub(in crate::worker) fn boundary(shared: &Shared, event: &RuntimeEvent) {
    if WORKER.get().is_none() {
        return;
    }
    match event {
        RuntimeEvent::TurnStarted { turn_id, .. } => {
            let Some(mut history) = TURNS.try_lock() else {
                tracing::warn!("dropped cache request start boundary");
                return;
            };
            let now = crate::logs::now_ms();
            if let Some(last) = history.back_mut() {
                last.end.get_or_insert(now);
            }
            if history.len() >= 64 {
                history.pop_front();
            }
            let effort = shared.snapshot.try_lock().and_then(|snapshot| {
                snapshot
                    .config_options
                    .as_ref()?
                    .as_array()?
                    .iter()
                    .find_map(|option| {
                        matches!(
                            option["category"].as_str(),
                            Some("thought_level" | "effort")
                        )
                        .then(|| option["currentValue"].as_str().map(str::to_owned))
                        .flatten()
                    })
            });
            history.push_back(Boundary {
                turn: turn_id.clone(),
                start: now,
                end: None,
                effort,
            });
        }
        RuntimeEvent::TurnEnded { turn_id, .. } => {
            if let Some(mut history) = TURNS.try_lock()
                && let Some(last) = history.back_mut()
                && last.turn == *turn_id
            {
                last.end = Some(crate::logs::now_ms());
            }
        }
        _ => {}
    }
}

pub(super) struct Producer {
    account: String,
    generation: String,
    route: String,
}

impl Producer {
    pub(super) fn new(args: &WorkerArgs, spec: &crate::provider::LaunchSpec) -> Self {
        Self {
            account: args.provider_account_id.as_str().to_owned(),
            generation: args.provider_generation_digest.clone(),
            route: route(spec, &args.provider),
        }
    }

    pub(super) fn record(
        &self,
        observer: &Observations,
        attempt: &Attempt,
        index: Option<u64>,
        compacted: Option<bool>,
    ) {
        let Some(shared) = WORKER.get().and_then(Weak::upgrade) else {
            return;
        };
        self.record_to(&shared, observer, attempt, index, compacted);
    }

    pub(super) fn record_to(
        &self,
        shared: &Shared,
        observer: &Observations,
        attempt: &Attempt,
        index: Option<u64>,
        compacted: Option<bool>,
    ) {
        if !matches!(
            observer.producer,
            super::Producer::Claude | super::Producer::Codex
        ) || observer.managed
        {
            return;
        }
        let (cowboy_turn, effort) = turn_for(attempt.start_ms);
        let evidence = Evidence {
            id: attempt.id.clone(),
            native: attempt.thread.clone(),
            native_turn: attempt.turn.clone(),
            cowboy_turn,
            account: self.account.clone(),
            effort,
            start_ms: attempt.start_ms,
            end_ms: attempt.end_ms,
            start_source: attempt.start_source.to_owned(),
            usage_source: attempt.usage_source.to_owned(),
            index,
            success: matches!(attempt.outcome, "usage" | "no_usage"),
            role: attempt.role.to_owned(),
            model: attempt.model.clone(),
            epoch: observer.epoch.clone(),
            generation: self.generation.clone(),
            route: self.route.clone(),
            prefix: observer.launch_prefix_fingerprint.clone(),
            compacted,
            date: Local
                .timestamp_millis_opt(attempt.start_ms)
                .single()
                .map(|date| date.format("%Y-%m-%d").to_string()),
            input: attempt.tokens.input,
            read: attempt.tokens.read,
            write: attempt
                .tokens
                .write
                .filter(|write| !attempt.tokens.cache_zero_is_unknown || *write != 0),
            write_5m: attempt.tokens.write_5m,
            write_1h: attempt.tokens.write_1h,
            output: attempt.tokens.output,
        };
        publish(shared, json!({"sessionUpdate":UPDATE,"evidence":evidence}));
    }
}

fn route(spec: &crate::provider::LaunchSpec, provider: &str) -> String {
    let mut hash = Sha256::new();
    let (prefix, keys): (&str, &[&str]) = if provider == "codex" {
        ("codex", &["OPENAI_BASE_URL"])
    } else {
        (
            "messages",
            &[
                "ANTHROPIC_BASE_URL",
                "CLAUDE_CODE_USE_BEDROCK",
                "CLAUDE_CODE_USE_VERTEX",
                "CLAUDE_CODE_USE_FOUNDRY",
                "AWS_REGION",
                "CLOUD_ML_REGION",
            ],
        )
    };
    for &key in keys {
        let value = spec.env.get(key).cloned().or_else(|| {
            (!spec.removes_inherited_env(key))
                .then(|| std::env::var(key).ok())
                .flatten()
        });
        let value = value.as_deref().unwrap_or("");
        hash.update(value.len().to_le_bytes());
        hash.update(value.as_bytes());
    }
    format!("{prefix}:{:x}", hash.finalize())[..25].to_owned()
}

fn turn_for(start: i64) -> (Option<String>, Option<String>) {
    TURNS
        .try_lock()
        .and_then(|history| {
            history
                .iter()
                .rev()
                .find(|entry| entry.start <= start && entry.end.is_none_or(|end| start < end))
                .map(|entry| (Some(entry.turn.clone()), entry.effort.clone()))
        })
        .unwrap_or_default()
}

fn publish(shared: &Shared, update: Value) {
    let Some(mut outbox) = shared.outbox.try_lock() else {
        tracing::warn!("dropped cache request observation during worker outbox contention");
        return;
    };
    if outbox.len() >= 64 {
        tracing::warn!("dropped cache request observation during worker outbox backlog");
        return;
    }
    let event = RuntimeEvent::Update { update, cmid: None };
    if !crate::worker::crashed_drain::should_suppress_event_locked(shared, &event) {
        shared.emit_locked(&mut outbox, event);
    }
}
