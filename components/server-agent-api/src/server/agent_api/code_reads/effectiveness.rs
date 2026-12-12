//! Bounded, best-effort effectiveness measurements. No source text or
//! fingerprints leave Controller memory.
use std::collections::{HashSet, VecDeque};
use std::sync::LazyLock;
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use serde_json::Value;
use sha2::{Digest, Sha256};

use super::capability_exposure::CapabilityPolicy;
use super::{PostEditMode, SessionMeta};

type Fingerprint = [u8; 8];

type PendingFiles = VecDeque<(String, Pending)>;

#[derive(Default)]
struct Tracker {
    sessions: VecDeque<(String, PendingFiles)>,
}

struct Pending {
    fingerprints: HashSet<Fingerprint>,
    at: Instant,
}

impl Tracker {
    fn update(
        &mut self,
        session: &str,
        path: &str,
        current: &HashSet<Fingerprint>,
        introduced: HashSet<Fingerprint>,
        now: Instant,
    ) -> Option<(usize, usize, u64)> {
        let mut files = self
            .sessions
            .iter()
            .position(|(id, _)| id == session)
            .and_then(|i| self.sessions.remove(i))
            .map_or_else(VecDeque::new, |(_, files)| files);
        let previous = files
            .iter()
            .position(|(name, _)| name == path)
            .and_then(|i| files.remove(i));
        let followup = previous.map(|(_, pending)| {
            let persisted = pending.fingerprints.intersection(current).count();
            (
                pending.fingerprints.len() - persisted,
                persisted,
                u64::try_from(now.duration_since(pending.at).as_millis()).unwrap_or(u64::MAX),
            )
        });
        if !introduced.is_empty() {
            if files.len() == 32 {
                files.pop_front();
            }
            files.push_back((
                path.to_owned(),
                Pending {
                    fingerprints: introduced,
                    at: now,
                },
            ));
        }
        if self.sessions.len() == 64 {
            self.sessions.pop_front();
        }
        self.sessions.push_back((session.to_owned(), files));
        followup
    }
}

static TRACKER: LazyLock<Mutex<Tracker>> = LazyLock::new(Mutex::default);

fn fingerprint(path: &str, diagnostic: &Value) -> Fingerprint {
    let mut hash = Sha256::new();
    hash.update(path.len().to_le_bytes());
    hash.update(path);
    for key in ["severity", "code", "source", "message"] {
        let value = diagnostic[key].to_string();
        hash.update(value.len().to_le_bytes());
        hash.update(value);
    }
    hash.finalize()[..8].try_into().expect("eight byte prefix")
}

fn candidates(file: &Value) -> impl Iterator<Item = &Value> {
    file["diagnostics"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|diagnostic| {
            file["comparison"]["candidates"]
                .as_array()
                .into_iter()
                .flatten()
                .any(|candidate| {
                    ["line", "column", "code", "source", "severity"]
                        .iter()
                        .all(|key| diagnostic[*key] == candidate[*key])
                })
        })
}

pub(super) fn observe(
    meta: &SessionMeta,
    policy: CapabilityPolicy,
    observation: &Value,
    compute_time: Duration,
    delivered: bool,
) {
    use crate::store::eval_facts::capture::{
        self,
        observations::{SessionContext, count, post_edit},
    };
    let capture_id = capture::enabled().then(uuid::Uuid::new_v4);
    let now = Instant::now();
    let provider = meta.provider.as_str();
    let run_mode = policy.run_mode.as_str();
    let mode = match policy.post_edit {
        PostEditMode::Off => "off",
        PostEditMode::Shadow => "shadow",
        PostEditMode::Inject => "inject",
    };
    let (mut files, mut introduced_errors, mut introduced_warnings, mut escalated) = (0, 0, 0, 0);
    for (index, file) in observation["files"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
    {
        files += 1;
        escalated += file["comparison"]["escalated"].as_u64().unwrap_or(0);
        let Some(path) = file["path"].as_str() else {
            continue;
        };
        if file["state"] != "document_current" || file["truncated"] == true {
            continue;
        }
        let mut introduced = HashSet::new();
        for diagnostic in candidates(file) {
            match diagnostic["severity"].as_str() {
                Some("error") => introduced_errors += 1,
                Some("warning") => introduced_warnings += 1,
                _ => continue,
            }
            if introduced.len() < 32 {
                introduced.insert(fingerprint(path, diagnostic));
            }
        }
        let current = file["diagnostics"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|diagnostic| fingerprint(path, diagnostic))
            .collect();
        // Do not wait on another session's telemetry.
        let followup = TRACKER
            .try_lock()
            .and_then(|mut tracker| tracker.update(&meta.id, path, &current, introduced, now));
        if let Some((resolved, persisted, elapsed_ms)) = followup {
            if let Some(id) = capture_id {
                for (outcome, diagnostics) in [("resolved", resolved), ("persisted", persisted)] {
                    if diagnostics > 0 {
                        post_edit(
                            SessionContext::from_meta(meta),
                            "followup",
                            Some(&(id, index, outcome)),
                            outcome,
                            Some(count(elapsed_ms)),
                            Some(count(diagnostics as u64)),
                        );
                    }
                }
            }
            tracing::info!(
                event_name = signal_codes::SignalCode::CowboyCodePostEditFollowup.as_str(),
                provider,
                run_mode,
                mode,
                resolved,
                persisted,
                edits_between = 1,
                elapsed_ms
            );
        }
    }
    if let Some(id) = capture_id {
        post_edit(
            SessionContext::from_meta(meta),
            "observation",
            Some(&id),
            if delivered { "delivered" } else { "observed" },
            None,
            Some(introduced_errors + introduced_warnings),
        );
    }
    tracing::info!(
        event_name = signal_codes::SignalCode::CowboyCodePostEditObservation.as_str(),
        provider,
        run_mode,
        mode,
        files,
        introduced_errors,
        introduced_warnings,
        escalated,
        compute_ms = u64::try_from(compute_time.as_millis()).unwrap_or(u64::MAX),
        delivered
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn post_edit_effectiveness_followup_and_eviction() {
        let mut tracker = Tracker::default();
        let now = Instant::now();
        let current = HashSet::from([[1; 8], [2; 8]]);
        assert!(
            tracker
                .update("s", "a", &current, current.clone(), now)
                .is_none()
        );
        assert_eq!(
            tracker.update("s", "a", &HashSet::from([[1; 8]]), HashSet::new(), now),
            Some((1, 1, 0))
        );
        assert!(
            tracker
                .update("s", "a", &current, current.clone(), now)
                .is_none()
        );
        for i in 0..32 {
            tracker.update("s", &i.to_string(), &current, current.clone(), now);
        }
        assert!(
            tracker
                .update("s", "a", &current, HashSet::new(), now)
                .is_none()
        );
        for i in 0..64 {
            tracker.update(&i.to_string(), "a", &current, current.clone(), now);
        }
        assert_eq!(tracker.sessions.len(), 64);
        assert!(
            tracker
                .update("s", "0", &current, HashSet::new(), now)
                .is_none()
        );
    }
}
