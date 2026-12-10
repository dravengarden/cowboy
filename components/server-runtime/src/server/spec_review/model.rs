//! Public JSON projections and the subset of Vasco's pure bundle response that
//! inspection needs. Approval state and digests are Vasco's, never inferred
//! from metadata text or reimplemented here.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(in crate::server) struct SpecChangeSummary {
    pub id: String,
    pub title: String,
    pub kind: String,
    pub areas: Vec<String>,
    pub targets: Vec<String>,
    pub dir: String,
    pub path: String,
    /// Vasco's "Draft", "Approved" or "Amended".
    pub state: String,
    pub digest: String,
    pub touched: bool,
}

#[derive(Clone, Debug, Serialize)]
pub(in crate::server) struct LivingSpecSummary {
    pub path: String,
    pub title: String,
    pub areas: Vec<String>,
    pub line_count: usize,
    pub requirement_count: usize,
}

#[derive(Clone, Debug, Serialize)]
pub(in crate::server) struct ClosedSpecSnapshot {
    pub chg_id: String,
    /// The closing commit, not its checkpoint parent.
    pub commit_sha: String,
    pub spec_md: String,
    pub spec_ts: String,
}

#[derive(Default, Serialize)]
pub(in crate::server) struct Inspection {
    pub available: bool,
    pub vasco_version: Option<String>,
    pub diagnostic: Option<String>,
    pub pinned_spec_id: Option<String>,
    pub active_spec_id: Option<String>,
    pub worktree_changes: Vec<SpecChangeSummary>,
    pub active_changes: Vec<SpecChangeSummary>,
    pub living_specs: Vec<LivingSpecSummary>,
    pub closed_snapshot: Option<ClosedSpecSnapshot>,
}

impl Inspection {
    pub fn new(pin: Option<String>) -> Self {
        Self {
            active_spec_id: pin.clone(),
            pinned_spec_id: pin,
            ..Default::default()
        }
    }

    pub fn diagnose(&mut self, message: impl AsRef<str>) {
        let message = message.as_ref();
        // Diagnostics are a bounded UI hint, not a second copy of the bundle.
        let diagnostic = self.diagnostic.get_or_insert_with(String::new);
        if diagnostic.len() >= 4096 {
            return;
        }
        if !diagnostic.is_empty() {
            diagnostic.push('\n');
        }
        for ch in message.chars().take(512) {
            diagnostic.push(ch);
        }
    }
}

#[derive(Default, Serialize)]
pub(in crate::server) struct FileResponse {
    pub path: String,
    pub text: String,
    /// A canonical *change package* digest. Living specs, invalid metadata
    /// and truncated previews have no approvable digest.
    pub digest: Option<String>,
    pub blob_oid: Option<String>,
    pub truncated: bool,
    pub spec_meta: Option<Value>,
    pub derived_state: Option<String>,
    pub approved_blob: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub approval_action: Option<crate::server::pinned_docs::resources::ReviewApprovalAction>,
}

#[derive(Serialize)]
pub(in crate::server) struct BlobResponse {
    pub oid: String,
    pub text: String,
    pub truncated: bool,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::server) struct Bundle {
    pub files: BTreeMap<String, String>,
    pub touched_paths: Vec<String>,
}

#[derive(Deserialize)]
pub(in crate::server) struct Evaluation {
    pub index: EvaluatedIndex,
    pub status: Vec<SpecChangeSummary>,
    pub diagnostics: Vec<Diagnostic>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::server) struct EvaluatedIndex {
    pub config: Config,
    changes: Vec<EvaluatedChange>,
    living_specs: Vec<EvaluatedLivingSpec>,
}

#[derive(Deserialize)]
pub(in crate::server) struct Config {
    #[serde(default)]
    areas: BTreeMap<String, Area>,
}

#[derive(Deserialize)]
struct Area {
    specs: Vec<String>,
}

impl Config {
    pub fn living_roots(&self) -> impl Iterator<Item = &str> {
        self.areas
            .values()
            .flat_map(|area| area.specs.iter().map(String::as_str))
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::server) struct EvaluatedChange {
    pub markdown_path: String,
    pub metadata_path: String,
    pub meta: Value,
    pub digest: String,
    pub state: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EvaluatedLivingSpec {
    path: String,
    title: String,
    areas: Vec<String>,
    line_count: usize,
    requirements: Vec<serde::de::IgnoredAny>,
}

#[derive(Deserialize)]
pub(in crate::server) struct Diagnostic {
    code: String,
    pub file: String,
    pub message: String,
}

impl Diagnostic {
    /// Inspection sends spec text, not the entire source tree, committed
    /// baseline or reference inventory. Do not claim that an uninspected
    /// anchor, HEAD baseline or cross-change reference is broken.
    pub fn inspectable(&self) -> bool {
        if self.code == "DUPLICATE_REQUIREMENT_ID" && self.file.starts_with("specs/changes/") {
            return false;
        }
        !matches!(
            self.code.as_str(),
            "MISSING_BASELINE"
                | "MISSING_TEST_ANCHOR"
                | "MISSING_CHECK_ANCHOR"
                | "MISSING_STORY_ANCHOR"
                | "MISSING_SPEC_REF"
                | "CROSS_REPO_REF_UNCHECKED"
        )
    }
}

impl Evaluation {
    pub fn living_specs(&self) -> Vec<LivingSpecSummary> {
        self.index
            .living_specs
            .iter()
            .map(|spec| LivingSpecSummary {
                path: spec.path.clone(),
                title: spec.title.clone(),
                areas: spec.areas.clone(),
                line_count: spec.line_count,
                requirement_count: spec.requirements.len(),
            })
            .collect()
    }

    pub fn change_for_file(&self, path: &str) -> Option<&EvaluatedChange> {
        self.index
            .changes
            .iter()
            .find(|change| change.markdown_path == path || change.metadata_path == path)
    }
}

pub(in crate::server) fn valid_change_id(id: &str) -> bool {
    id.strip_prefix("chg-").is_some_and(|id| {
        id.len() == 6
            && id
                .bytes()
                .all(|ch| b"0123456789abcdefghjkmnpqrstvwxyz".contains(&ch))
    })
}

// Same directory identity as Vasco's contract, not a fuzzy substring match.
pub(in crate::server) fn change_id(dir: &str) -> Option<&str> {
    let name = dir.strip_prefix("specs/changes/")?;
    let id = name.get(..10)?;
    let slug = name.get(10..)?.strip_prefix('-')?;
    (valid_change_id(id)
        && slug.split('-').all(|part| {
            !part.is_empty()
                && part
                    .bytes()
                    .all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit())
        }))
    .then_some(id)
}

pub(in crate::server) fn change_dir(path: &str) -> Option<&str> {
    let rest = path.strip_prefix("specs/changes/")?;
    let (name, _) = rest.split_once('/')?;
    let dir = &path[..("specs/changes/".len() + name.len())];
    change_id(dir).map(|_| dir)
}
