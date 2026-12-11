use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub(super) const DAY_MS: i64 = 86_400_000;
// A closed UTC day is not yet a settled diagnostic window. Give the
// asynchronous writers a bounded grace period before making its rollup durable.
pub(super) const SETTLE_MS: i64 = 5 * 60_000;
pub(super) const RETENTION: i64 = 45;
pub(super) const MAX_ROWS: usize = 3072;
pub(super) const MAX_TRIAGE: usize = 4096;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Row {
    pub source: String,
    pub owner: Option<String>,
    pub code: String,
    pub submitted_code: Option<String>,
    pub build: Option<String>,
    pub path: String,
    pub count: u64,
    pub failures: u64,
    #[serde(default)]
    pub lost: u64,
}

impl Row {
    pub fn key(&self) -> String {
        format!(
            "{}/{}/{}",
            self.owner.as_deref().unwrap_or("global"),
            self.code,
            self.submitted_code.as_deref().unwrap_or("")
        )
    }

    pub fn visible(&self, owner: Option<&str>) -> bool {
        owner.is_none() || self.owner.is_none() || self.owner.as_deref() == owner
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Coverage {
    pub source: String,
    pub complete: bool,
    pub traffic: u64,
    pub issues: Vec<String>,
}

impl Coverage {
    pub fn unavailable(source: &str, reason: &str) -> Self {
        Self {
            source: source.into(),
            complete: false,
            traffic: 0,
            issues: vec![reason.into()],
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Day {
    pub day: i64,
    pub rows: Vec<Row>,
    pub coverage: Vec<Coverage>,
    pub notice: Notice,
    /// Older checkpoints did not prove the window was settled or inventory
    /// all participating sources. Keep their rows, never upgrade their proof.
    #[serde(default)]
    pub settled_at_ms: Option<i64>,
    #[serde(default)]
    pub expected_sources: Vec<String>,
}

impl Day {
    pub fn settled(&self) -> bool {
        self.settled_at_ms.is_some_and(|at| {
            at >= self
                .day
                .saturating_add(1)
                .saturating_mul(DAY_MS)
                .saturating_add(SETTLE_MS)
        })
    }

    pub fn source_complete(&self, source: &str) -> bool {
        if !self.settled() || !self.expected_sources.iter().any(|name| name == source) {
            return false;
        }
        let mut matches = self
            .coverage
            .iter()
            .filter(|coverage| coverage.source == source);
        matches.next().is_some_and(|coverage| coverage.complete) && matches.next().is_none()
    }

    pub fn complete(&self) -> bool {
        self.settled()
            && !self.expected_sources.is_empty()
            && self
                .expected_sources
                .iter()
                .all(|source| self.source_complete(source))
            && self.coverage.iter().all(|coverage| coverage.complete)
    }
    pub fn comparable_to(&self, other: &Self) -> bool {
        self.complete()
            && other.complete()
            && self
                .expected_sources
                .iter()
                .collect::<std::collections::BTreeSet<_>>()
                == other
                    .expected_sources
                    .iter()
                    .collect::<std::collections::BTreeSet<_>>()
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub(super) enum Notice {
    #[default]
    Unread,
    /// Persist the exact target and id BEFORE attempting the queue write.
    Pending {
        target: Target,
        cmid: String,
        text: String,
    },
    Queued {
        target: Target,
        cmid: String,
    },
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Target {
    pub session: String,
    pub owner: Option<String>,
    pub created_at: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub(super) struct PathEvidence {
    pub source: String,
    pub path: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case", tag = "state")]
pub(super) enum Status {
    Open,
    Acknowledged {
        count: u64,
    },
    FixedPendingConfirm {
        fixed_at_build: String,
        deployed_at: i64,
        locked_by: Vec<String>,
    },
    Closed {
        fixed_at_build: String,
        deployed_at: i64,
        locked_by: Vec<String>,
    },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Triage {
    pub code: String,
    pub owner: Option<String>,
    pub submitted_code: Option<String>,
    pub paths: Vec<PathEvidence>,
    pub paths_complete: bool,
    pub status: Status,
    pub reopened: bool,
    pub last_count: u64,
    pub last_seen_day: i64,
    #[serde(default)]
    pub acknowledgement: Option<AcknowledgementEvidence>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct AcknowledgementEvidence {
    pub sources: Vec<String>,
    pub count: u64,
}
impl AcknowledgementEvidence {
    pub fn from_day(day: &Day, count: u64) -> Option<Self> {
        if !day.complete() {
            return None;
        }
        let mut sources = day.expected_sources.clone();
        sources.sort();
        sources.dedup();
        Some(Self { sources, count })
    }
}
impl Triage {
    pub fn new(row: &Row, day: i64) -> Self {
        Self {
            code: row.code.clone(),
            owner: row.owner.clone(),
            submitted_code: row.submitted_code.clone(),
            paths: Vec::new(),
            paths_complete: true,
            status: Status::Open,
            reopened: false,
            last_count: 0,
            last_seen_day: day,
            acknowledgement: None,
        }
    }
    pub fn visible(&self, owner: Option<&str>) -> bool {
        owner.is_none() || self.owner.is_none() || self.owner.as_deref() == owner
    }
}

/// Observed deployment order, not lexicographic comparison of opaque build
/// labels and not a claim about a remote Machine whose build is unknown.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub(super) struct Builds {
    pub witnessed: BTreeMap<String, i64>,
    /// Verified source order, where the immutable artifact exposes one.
    pub source_order: BTreeMap<String, i64>,
    pub current_web: Option<String>,
    pub current_controller: Option<String>,
}

impl Builds {
    pub fn observe(&mut self, source: &str, build: String, at: i64, source_order: Option<i64>) {
        if self.witnessed.len() >= 512 && !self.witnessed.contains_key(&build) {
            return;
        }
        self.witnessed.entry(build.clone()).or_insert(at);
        if let Some(order) = source_order {
            self.source_order.entry(build.clone()).or_insert(order);
        }
        match source {
            "ui" => self.current_web = Some(build),
            "controller" => self.current_controller = Some(build),
            _ => {}
        }
    }

    pub fn older(&self, candidate: &str, fixed: &str) -> bool {
        self.source_order
            .get(candidate)
            .zip(self.source_order.get(fixed))
            .is_some_and(|(actual, fixed)| actual < fixed)
    }

    pub fn at_least(&self, observed: Option<&str>, fixed: &str) -> bool {
        let Some(observed) = observed else {
            return false;
        };
        (observed == fixed && self.witnessed.contains_key(fixed))
            || self
                .source_order
                .get(observed)
                .zip(self.source_order.get(fixed))
                .is_some_and(|(actual, fixed)| actual > fixed)
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Ledger {
    pub schema: u16,
    pub days: Vec<Day>,
    pub triage: BTreeMap<String, Triage>,
    pub builds: Builds,
}

impl Default for Ledger {
    fn default() -> Self {
        Self {
            schema: 1,
            days: Vec::new(),
            triage: BTreeMap::new(),
            builds: Builds::default(),
        }
    }
}
