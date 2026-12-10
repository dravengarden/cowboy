use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

pub const UPDATE: &str = "cowboy_cache_request_observed";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Binding {
    pub session: String,
    pub agent_no: i32,
    pub owner: String,
    pub provider: String,
    pub account: String,
    pub native: Option<String>,
    pub context: Option<u64>,
}

impl Binding {
    pub fn from_meta(meta: crate::model::SessionMeta) -> Option<Self> {
        if meta.system
            || meta.closing
            || meta.trashed_at_ms.is_some()
            || meta
                .execution_binding
                .as_ref()
                .is_some_and(|binding| binding.managed().is_some())
        {
            return None;
        }
        Some(Self {
            session: meta.id,
            agent_no: i32::try_from(meta.active_agent_no).ok()?,
            owner: meta.owner_user_id?,
            provider: meta.provider,
            account: meta.provider_account_id.as_str().to_owned(),
            native: meta.agent_session_id,
            context: meta
                .usage
                .filter(|usage| !usage.stale_after_compaction())
                .map(|usage| usage.used),
        })
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Delegation {
    #[default]
    Unknown,
    Progressing,
    Blocked,
    Settled,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Attempt {
    pub id: String,
    pub native: String,
    pub native_turn: Option<String>,
    pub cowboy_turn: Option<String>,
    pub account: String,
    pub effort: Option<String>,
    pub start_ms: i64,
    pub end_ms: i64,
    pub start_source: String,
    pub usage_source: String,
    pub index: Option<u64>,
    pub success: bool,
    pub role: String,
    pub model: Option<String>,
    pub epoch: String,
    pub generation: String,
    pub route: String,
    pub prefix: String,
    pub compacted: Option<bool>,
    pub date: Option<String>,
    pub input: Option<u64>,
    pub read: Option<u64>,
    pub write: Option<u64>,
    pub write_5m: Option<u64>,
    pub write_1h: Option<u64>,
    pub output: Option<u64>,
}

impl Attempt {
    pub(super) fn cache_prefix(&self) -> Option<u64> {
        self.read?.checked_add(self.write?)
    }

    pub fn retention_ms(&self) -> Option<i64> {
        (self.read == Some(0))
            .then(|| self.write_retention_ms())
            .flatten()
    }

    pub(super) fn write_retention_ms(&self) -> Option<i64> {
        if !self.success || self.role != "parent" {
            return None;
        }
        let (short, long) = (self.write_5m?, self.write_1h?);
        if self.write == short.checked_add(long) {
            match (short, long) {
                (0, 1..) => Some(3_600_000),
                (1.., 0) => Some(300_000),
                _ => None,
            }
        } else {
            None
        }
    }

    pub fn valid(&self) -> bool {
        self.start_ms > 0
            && self.end_ms >= self.start_ms
            && [
                &self.id,
                &self.native,
                &self.epoch,
                &self.generation,
                &self.account,
                &self.route,
                &self.prefix,
                &self.start_source,
                &self.usage_source,
            ]
            .into_iter()
            .all(|value| value.len() <= 256)
            && [
                &self.native_turn,
                &self.cowboy_turn,
                &self.effort,
                &self.model,
                &self.date,
            ]
            .into_iter()
            .flatten()
            .all(|value| value.len() <= 256)
            && matches!(
                self.role.as_str(),
                "parent" | "subagent" | "auxiliary" | "unknown"
            )
            && [
                self.input,
                self.read,
                self.write,
                self.write_5m,
                self.write_1h,
                self.output,
            ]
            .into_iter()
            .flatten()
            .all(|tokens| tokens <= super::super::turn_cache_facts::MAX_SAFE_TOKENS)
    }
}

pub(super) fn invalidations(previous: &Attempt, next: &Attempt) -> Vec<&'static str> {
    let mut causes = Vec::new();
    for (changed, cause) in [
        (previous.native != next.native, "conversation"),
        (previous.epoch != next.epoch, "worker_epoch"),
        (previous.generation != next.generation, "generation"),
        (previous.route != next.route, "route"),
        (
            previous.model.is_some() && next.model.is_some() && previous.model != next.model,
            "model",
        ),
        (previous.prefix != next.prefix, "launch_prefix"),
        (
            previous.effort.is_some() && next.effort.is_some() && previous.effort != next.effort,
            "effort",
        ),
        (next.compacted == Some(true), "compaction"),
        (
            previous.date.is_some() && next.date.is_some() && previous.date != next.date,
            "date",
        ),
    ] {
        if changed {
            causes.push(cause);
        }
    }
    causes
}

pub(super) fn classify(previous: &Attempt, next: &Attempt) -> &'static str {
    if !previous.success || !next.success {
        return "ambiguous";
    }
    match (previous.cache_prefix(), next.read, next.write) {
        (Some(prefix @ 1..), Some(read), _) if read >= prefix => "warm",
        (Some(prefix @ 1..), Some(0), Some(write)) if write >= prefix => "cold",
        _ if previous.write.is_none() && next.write.is_none() => {
            let (Some(prev_in), Some(next_in), Some(next_read)) =
                (previous.input, next.input, next.read)
            else {
                return "ambiguous";
            };
            if prev_in < 1_024 || next_in < prev_in {
                "ambiguous"
            } else if next_read >= prev_in.saturating_mul(80) / 100 {
                "warm"
            } else if next_read <= prev_in / 10 {
                "cold"
            } else {
                "ambiguous"
            }
        }
        _ => "ambiguous",
    }
}

pub(super) fn shadow(
    previous: &Attempt,
    next: &Attempt,
    retention: Option<i64>,
    progress_at: impl Fn(i64) -> Option<Delegation>,
    compatible: bool,
    classification: &str,
) -> Value {
    let Some((ttl, prefix)) = retention.zip(previous.cache_prefix()) else {
        return json!({"shadow":true,"would_send":null,"reason":"retention_or_prefix_unknown"});
    };
    let gap = next.start_ms.saturating_sub(previous.start_ms);
    let cadence = ttl.saturating_sub(600_000.max(ttl * 15 / 100));
    if ttl < 900_000 || prefix < 80_000 || !compatible {
        return json!({"shadow":true,"would_send":false,"est_read_cost":0,"est_saving":0});
    }
    if previous.start_ms.saturating_add(cadence) < previous.end_ms {
        return json!({"shadow":true,"would_send":null,"reason":"request_active_at_due_time"});
    }
    let mut count = 0;
    for step in 1..=8 {
        let offset = step * cadence;
        if offset >= gap {
            break;
        }
        match progress_at(previous.start_ms + offset) {
            Some(Delegation::Progressing) => count = step,
            Some(Delegation::Blocked | Delegation::Settled) => break,
            Some(Delegation::Unknown) | None => {
                return json!({"shadow":true,"would_send":null,"known_due_attempts":count,
                    "reason":"progress_at_due_time_unknown","first_due_ms":previous.start_ms+cadence});
            }
        }
    }
    if count > 0 && classification == "ambiguous" {
        return json!({"shadow":true,"would_send":true,"attempts":count,"cadence_ms":cadence,
            "first_due_ms":previous.start_ms+cadence,"reason":"wake_classification_unknown"});
    }
    // Base-input-equivalent units using observed progress near the due time.
    #[allow(clippy::cast_precision_loss)]
    let read_cost = prefix as f64 * 0.1 * count as f64;
    #[allow(clippy::cast_precision_loss)]
    let avoided = if count > 0 && classification == "cold" && gap < count * cadence + ttl {
        prefix as f64 * 1.9
    } else {
        0.0
    };
    json!({"shadow":true,"would_send":count>0,"attempts":count,"cadence_ms":cadence,
        "first_due_ms":(count>0).then_some(previous.start_ms + cadence),
        "progress_basis":"observed_near_due","est_read_cost":read_cost,"est_saving":avoided-read_cost})
}
