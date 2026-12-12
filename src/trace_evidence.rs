//! Local trace identity and clock fields shared by admission and retained reads.
use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};

pub(crate) const LOCAL_TRACE_SCOPE: &str = "cowboy.local_trace_scope.v1";

/// Controller-observed session lifetime used by retained local span evidence.
/// The record is diagnostic evidence. A reader must recheck the current Hub.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TraceSession {
    pub session_id: String,
    pub created_at_ms: i64,
    pub context_generation: u64,
    pub agent_no: u32,
    pub owner_hash: String,
    pub execution_machine: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg(feature = "full")]
pub(crate) struct LocalTraceScope {
    pub session: TraceSession,
    pub correlation_key: String,
    pub emitter_machine: Option<String>,
}

#[cfg(feature = "full")]
pub(crate) fn legacy_export_allows_time(started_ns: u64, duration_ns: u64, now: u64) -> bool {
    started_ns >= now.saturating_sub(7 * 86_400_000_000_000)
        && started_ns.saturating_add(duration_ns) <= now.saturating_add(300_000_000_000)
}

pub fn owner_hash(principal: &str) -> String {
    format!("{:x}", Sha256::digest(principal.as_bytes()))
}
