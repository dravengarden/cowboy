use super::{UiLogBatch, valid_token};
use sha2::{Digest as _, Sha256};
use std::collections::{BTreeMap, VecDeque};

const UI_DEDUP_CAPACITY: usize = 4096;
#[derive(Default)]
pub(super) struct UiDedup {
    seen: BTreeMap<String, String>,
    order: VecDeque<String>,
}

pub(super) enum Admission {
    Legacy,
    Duplicate,
    New(String, String),
}

impl UiDedup {
    pub(super) fn check(
        &self,
        principal: &str,
        batch: &UiLogBatch,
    ) -> Result<Admission, &'static str> {
        let Some(batch_id) = &batch.batch_id else {
            return Ok(Admission::Legacy);
        };
        if !valid_token(batch_id, 128) {
            return Err("invalid UI batch identity");
        }
        let key = format!(
            "{:x}",
            Sha256::digest(format!("{principal}\0{batch_id}").as_bytes())
        );
        let digest = format!(
            "{:x}",
            Sha256::digest(
                serde_json::to_vec(batch).map_err(|cause| match cause.classify() {
                    serde_json::error::Category::Io => "UI batch encoding I/O error",
                    serde_json::error::Category::Syntax => "invalid UI batch syntax",
                    serde_json::error::Category::Data => "invalid UI batch data",
                    serde_json::error::Category::Eof => "incomplete UI batch",
                })?
            )
        );
        if let Some(previous) = self.seen.get(&key) {
            if previous != &digest {
                return Err("UI batch identity reused with different content");
            }
            return Ok(Admission::Duplicate);
        }
        Ok(Admission::New(key, digest))
    }
    pub(super) fn admit(&mut self, identity: String, digest: String) {
        self.order.push_back(identity.clone());
        self.seen.insert(identity, digest);
        while self.order.len() > UI_DEDUP_CAPACITY {
            if let Some(old) = self.order.pop_front() {
                self.seen.remove(&old);
            }
        }
    }
}
