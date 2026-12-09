//! Controller document translation orchestrator: persistent cache lookup,
//! single-flight coalescing per `cache_key`, per-account concurrency caps,
//! daily UTC token budgets, detached in-flight completion (queued-only
//! cancellation), and deterministic RFC 2119 post-validation.

use chrono::Utc;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::{Semaphore, watch};

use crate::store::Store;
use crate::store::doc_translation_cache::{
    DEFAULT_MAX_BYTES, DEFAULT_MAX_ROWS, DEFAULT_TOUCH_MIN_AGE_MS, DocTranslationCacheEntry,
};

use super::codex_transport::translate_via_codex;
use super::openai_compat::translate_via_openai_compat;
use super::route::{PROMPT_VER, RouteIdentity};
use super::validator::{ValidationOutcome, verify_translation};

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct BlockInput {
    pub id: String,
    pub block_hash: String,
    pub en_markdown: String,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum BlockStatus {
    Verified,
    Unverified,
    Failed,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct BlockResult {
    pub id: String,
    pub block_hash: String,
    pub status: BlockStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub translated_md: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unverified_reason: Option<String>,
    pub cached: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct TranslateBatchResponse {
    pub provider_model: String,
    pub route_hash: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub degraded_reason: Option<String>,
    pub budget_remaining: i64,
    pub results: Vec<BlockResult>,
}

#[derive(Clone, Debug)]
pub struct UpstreamBatchResult {
    pub translations: HashMap<String, String>,
    pub tokens_used: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum TranslateError {
    AuthRefreshRequired,
    MissingApiKey(String),
    DailyBudgetExceeded,
    Upstream(String),
}

impl TranslateError {
    pub fn degraded_code(&self) -> Option<&'static str> {
        match self {
            Self::AuthRefreshRequired => Some("auth_refresh_required"),
            Self::MissingApiKey(_) => Some("missing_api_key"),
            Self::DailyBudgetExceeded => Some("daily_budget_exceeded"),
            Self::Upstream(_) => None,
        }
    }

    pub fn message(&self) -> String {
        match self {
            Self::AuthRefreshRequired => {
                "Codex token expired — resume a Codex session to refresh or switch translation provider".to_owned()
            }
            Self::MissingApiKey(provider) => {
                format!("No API key configured for translation provider `{provider}`")
            }
            Self::DailyBudgetExceeded => {
                "Daily document translation token budget reached".to_owned()
            }
            Self::Upstream(msg) => msg.clone(),
        }
    }
}

pub type UpstreamBoxFuture =
    Pin<Box<dyn Future<Output = Result<UpstreamBatchResult, TranslateError>> + Send>>;

pub trait UpstreamTranslator: Send + Sync {
    fn translate(
        &self,
        route: RouteIdentity,
        target_lang: String,
        blocks: Vec<BlockInput>,
    ) -> UpstreamBoxFuture;
}

pub struct LiveUpstreamTranslator;

impl UpstreamTranslator for LiveUpstreamTranslator {
    fn translate(
        &self,
        route: RouteIdentity,
        target_lang: String,
        blocks: Vec<BlockInput>,
    ) -> UpstreamBoxFuture {
        Box::pin(async move {
            if route.provider_kind == "codex" {
                translate_via_codex(&route.model, &route.reasoning_effort, &target_lang, &blocks)
                    .await
            } else {
                translate_via_openai_compat(&route, &target_lang, &blocks).await
            }
        })
    }
}

#[derive(Default)]
struct DailyUsage {
    utc_day: i64,
    tokens_used: i64,
}

struct AccountLimitState {
    capacity: usize,
    semaphore: Arc<Semaphore>,
}

type InflightOutcome = Result<BlockResult, TranslateError>;

pub struct TranslationCoordinator {
    upstream: Arc<dyn UpstreamTranslator>,
    inflight: Mutex<HashMap<String, watch::Receiver<Option<InflightOutcome>>>>,
    limiters: Mutex<HashMap<String, AccountLimitState>>,
    usage: Mutex<HashMap<String, DailyUsage>>,
}

impl Default for TranslationCoordinator {
    fn default() -> Self {
        Self::with_upstream(Arc::new(LiveUpstreamTranslator))
    }
}

impl TranslationCoordinator {
    pub fn with_upstream(upstream: Arc<dyn UpstreamTranslator>) -> Self {
        Self {
            upstream,
            inflight: Mutex::new(HashMap::new()),
            limiters: Mutex::new(HashMap::new()),
            usage: Mutex::new(HashMap::new()),
        }
    }

    pub fn daily_tokens_used(&self, account_bucket: &str) -> i64 {
        let day = current_utc_day();
        let guard = self.usage.lock();
        guard
            .get(account_bucket)
            .filter(|u| u.utc_day == day)
            .map(|u| u.tokens_used)
            .unwrap_or(0)
    }

    fn record_tokens(&self, account_bucket: &str, tokens: i64) {
        if tokens <= 0 {
            return;
        }
        let day = current_utc_day();
        let mut guard = self.usage.lock();
        let entry = guard.entry(account_bucket.to_owned()).or_default();
        if entry.utc_day != day {
            entry.utc_day = day;
            entry.tokens_used = 0;
        }
        entry.tokens_used = entry.tokens_used.saturating_add(tokens);
    }

    fn semaphore_for(&self, account_bucket: &str, max_concurrency: usize) -> Arc<Semaphore> {
        let cap = max_concurrency.clamp(1, 8);
        let mut guard = self.limiters.lock();
        let entry = guard
            .entry(account_bucket.to_owned())
            .or_insert_with(|| AccountLimitState {
                capacity: cap,
                semaphore: Arc::new(Semaphore::new(cap)),
            });
        if entry.capacity != cap {
            entry.capacity = cap;
            entry.semaphore = Arc::new(Semaphore::new(cap));
        }
        Arc::clone(&entry.semaphore)
    }

    pub async fn translate_blocks(
        self: &Arc<Self>,
        store: Option<Store>,
        route: RouteIdentity,
        target_lang: String,
        blocks: Vec<BlockInput>,
        max_concurrency: usize,
        daily_token_budget: i64,
    ) -> TranslateBatchResponse {
        let route_hash = route.route_hash();
        let provider_model = route.provider_model_label();
        let bucket = route.account_bucket();
        let keys: Vec<String> = blocks
            .iter()
            .map(|b| route.cache_key(&b.en_markdown, &target_lang))
            .collect();

        let cached_by_key = load_cached_blocks(store.as_ref(), &keys).await;
        let mut final_results: Vec<Option<BlockResult>> = vec![None; blocks.len()];
        let (waiters, to_dispatch, mut degraded_reason) = self.partition_blocks(
            &blocks,
            &keys,
            &cached_by_key,
            &bucket,
            daily_token_budget,
            &mut final_results,
        );

        if !to_dispatch.is_empty() {
            let sem = self.semaphore_for(&bucket, max_concurrency);
            match sem.acquire_owned().await {
                Ok(permit) => {
                    let outcomes = self
                        .run_detached_batch(
                            permit,
                            store.clone(),
                            route,
                            target_lang,
                            bucket.clone(),
                            to_dispatch,
                        )
                        .await;
                    apply_batch_outcomes(
                        &blocks,
                        outcomes,
                        &mut final_results,
                        &mut degraded_reason,
                    );
                }
                Err(_) => {
                    self.clear_inflight(
                        &to_dispatch,
                        &TranslateError::Upstream("limiter closed".into()),
                    );
                }
            }
        }

        await_single_flight_waiters(waiters, &mut final_results, &mut degraded_reason).await;

        let remaining = (daily_token_budget - self.daily_tokens_used(&bucket)).max(0);
        TranslateBatchResponse {
            provider_model,
            route_hash,
            degraded_reason,
            budget_remaining: remaining,
            results: finalize_results(blocks, final_results),
        }
    }

    fn partition_blocks(
        &self,
        blocks: &[BlockInput],
        keys: &[String],
        cached_by_key: &HashMap<String, String>,
        bucket: &str,
        daily_token_budget: i64,
        final_results: &mut [Option<BlockResult>],
    ) -> (Vec<SingleFlightWaiter>, Vec<DispatchItem>, Option<String>) {
        let mut waiters = Vec::new();
        let mut to_dispatch = Vec::new();
        let mut degraded_reason = None;
        let mut inflight = self.inflight.lock();

        for (idx, (block, key)) in blocks.iter().zip(keys.iter()).enumerate() {
            if let Some(md) = cached_by_key.get(key) {
                final_results[idx] = Some(BlockResult {
                    id: block.id.clone(),
                    block_hash: block.block_hash.clone(),
                    status: BlockStatus::Verified,
                    translated_md: Some(md.clone()),
                    unverified_reason: None,
                    cached: true,
                });
                continue;
            }
            if let Some(rx) = inflight.get(key) {
                waiters.push((idx, block.id.clone(), block.block_hash.clone(), rx.clone()));
                continue;
            }
            let used = self.daily_tokens_used(bucket);
            if daily_token_budget <= 0 || used >= daily_token_budget {
                degraded_reason = Some("daily_budget_exceeded".to_owned());
                final_results[idx] = Some(BlockResult {
                    id: block.id.clone(),
                    block_hash: block.block_hash.clone(),
                    status: BlockStatus::Failed,
                    translated_md: None,
                    unverified_reason: Some(TranslateError::DailyBudgetExceeded.message()),
                    cached: false,
                });
                continue;
            }
            let (tx, rx) = watch::channel(None);
            inflight.insert(key.clone(), rx);
            to_dispatch.push((idx, key.clone(), block.clone(), tx));
        }
        (waiters, to_dispatch, degraded_reason)
    }

    async fn run_detached_batch(
        self: &Arc<Self>,
        permit: tokio::sync::OwnedSemaphorePermit,
        store: Option<Store>,
        route: RouteIdentity,
        target_lang: String,
        bucket: String,
        to_dispatch: Vec<DispatchItem>,
    ) -> Vec<(usize, InflightOutcome)> {
        let batch_blocks: Vec<BlockInput> =
            to_dispatch.iter().map(|(_, _, b, _)| b.clone()).collect();
        let dispatch_keys: Vec<(usize, String, BlockInput)> = to_dispatch
            .iter()
            .map(|(idx, key, b, _)| (*idx, key.clone(), b.clone()))
            .collect();
        let senders: Vec<(String, watch::Sender<Option<InflightOutcome>>)> = to_dispatch
            .into_iter()
            .map(|(_, key, _, tx)| (key, tx))
            .collect();

        let coord = Arc::clone(self);
        let handle = tokio::spawn(async move {
            let _permit = permit;
            let upstream_res = coord
                .upstream
                .translate(route.clone(), target_lang.clone(), batch_blocks)
                .await;
            let (outcomes, verified_entries) = match upstream_res {
                Ok(batch) => {
                    coord.record_tokens(&bucket, batch.tokens_used);
                    evaluate_upstream_batch(&route, &target_lang, dispatch_keys, batch)
                }
                Err(err) => {
                    let errs = dispatch_keys
                        .into_iter()
                        .map(|(idx, _, _)| (idx, Err(err.clone())))
                        .collect();
                    (errs, Vec::new())
                }
            };
            if let Some(ref db) = store
                && !verified_entries.is_empty()
            {
                let _ = db.put_doc_translations(&verified_entries).await;
                let _ = db
                    .trim_doc_translation_cache_lru(DEFAULT_MAX_BYTES, DEFAULT_MAX_ROWS)
                    .await;
            }
            let mut inflight = coord.inflight.lock();
            for ((key, tx), (_, outcome)) in senders.into_iter().zip(outcomes.iter()) {
                inflight.remove(&key);
                let _ = tx.send(Some(outcome.clone()));
            }
            outcomes
        });
        handle.await.unwrap_or_default()
    }

    fn clear_inflight(&self, dispatched: &[DispatchItem], err: &TranslateError) {
        let mut inflight = self.inflight.lock();
        for (_, key, _, tx) in dispatched {
            inflight.remove(key);
            let _ = tx.send(Some(Err(err.clone())));
        }
    }
}

type SingleFlightWaiter = (
    usize,
    String,
    String,
    watch::Receiver<Option<InflightOutcome>>,
);
type DispatchItem = (
    usize,
    String,
    BlockInput,
    watch::Sender<Option<InflightOutcome>>,
);

async fn load_cached_blocks(store: Option<&Store>, keys: &[String]) -> HashMap<String, String> {
    let mut cached_by_key = HashMap::new();
    let Some(db) = store else {
        return cached_by_key;
    };
    if keys.is_empty() {
        return cached_by_key;
    }
    if let Ok(hits) = db.get_doc_translations(keys).await {
        let hit_keys: Vec<String> = hits.iter().map(|h| h.cache_key.clone()).collect();
        for hit in hits {
            cached_by_key.insert(hit.cache_key, hit.translated_md);
        }
        if !hit_keys.is_empty() {
            let db_clone = db.clone();
            tokio::spawn(async move {
                let _ = db_clone
                    .touch_doc_translations_debounced(&hit_keys, now_ms(), DEFAULT_TOUCH_MIN_AGE_MS)
                    .await;
            });
        }
    }
    cached_by_key
}

fn evaluate_upstream_batch(
    route: &RouteIdentity,
    target_lang: &str,
    dispatch_keys: Vec<(usize, String, BlockInput)>,
    batch: UpstreamBatchResult,
) -> (Vec<(usize, InflightOutcome)>, Vec<DocTranslationCacheEntry>) {
    let ts = now_ms();
    let r_hash = route.route_hash();
    let p_label = route.provider_model_label();
    let mut verified_entries = Vec::new();
    let mut outcomes = Vec::with_capacity(dispatch_keys.len());

    for (idx, key, block) in dispatch_keys {
        let outcome = match batch.translations.get(&block.id) {
            Some(translated_md) => match verify_translation(&block.en_markdown, translated_md) {
                ValidationOutcome::Verified => {
                    verified_entries.push(DocTranslationCacheEntry {
                        cache_key: key,
                        route_hash: r_hash.clone(),
                        target_lang: target_lang.to_owned(),
                        provider_model: p_label.clone(),
                        prompt_ver: PROMPT_VER.to_owned(),
                        translated_md: translated_md.clone(),
                        byte_len: i32::try_from(translated_md.len()).unwrap_or(i32::MAX),
                        created_at_ms: ts,
                        last_accessed_ms: ts,
                    });
                    Ok(BlockResult {
                        id: block.id,
                        block_hash: block.block_hash,
                        status: BlockStatus::Verified,
                        translated_md: Some(translated_md.clone()),
                        unverified_reason: None,
                        cached: false,
                    })
                }
                ValidationOutcome::Unverified(reason) => Ok(BlockResult {
                    id: block.id,
                    block_hash: block.block_hash,
                    status: BlockStatus::Unverified,
                    translated_md: Some(translated_md.clone()),
                    unverified_reason: Some(reason),
                    cached: false,
                }),
            },
            None => Ok(BlockResult {
                id: block.id,
                block_hash: block.block_hash,
                status: BlockStatus::Failed,
                translated_md: None,
                unverified_reason: Some("provider omitted block from response".to_owned()),
                cached: false,
            }),
        };
        outcomes.push((idx, outcome));
    }
    (outcomes, verified_entries)
}

fn apply_batch_outcomes(
    blocks: &[BlockInput],
    outcomes: Vec<(usize, InflightOutcome)>,
    final_results: &mut [Option<BlockResult>],
    degraded_reason: &mut Option<String>,
) {
    for (idx, outcome) in outcomes {
        match outcome {
            Ok(res) => final_results[idx] = Some(res),
            Err(err) => {
                if let Some(code) = err.degraded_code() {
                    *degraded_reason = Some(code.to_owned());
                }
                final_results[idx] = Some(BlockResult {
                    id: blocks[idx].id.clone(),
                    block_hash: blocks[idx].block_hash.clone(),
                    status: BlockStatus::Failed,
                    translated_md: None,
                    unverified_reason: Some(err.message()),
                    cached: false,
                });
            }
        }
    }
}

async fn await_single_flight_waiters(
    waiters: Vec<SingleFlightWaiter>,
    final_results: &mut [Option<BlockResult>],
    degraded_reason: &mut Option<String>,
) {
    for (idx, id, block_hash, mut rx) in waiters {
        let outcome = loop {
            if let Some(val) = rx.borrow().clone() {
                break val;
            }
            if rx.changed().await.is_err() {
                break Err(TranslateError::Upstream("inflight request dropped".into()));
            }
        };
        match outcome {
            Ok(mut res) => {
                res.id = id;
                res.block_hash = block_hash;
                final_results[idx] = Some(res);
            }
            Err(err) => {
                if let Some(code) = err.degraded_code() {
                    *degraded_reason = Some(code.to_owned());
                }
                final_results[idx] = Some(BlockResult {
                    id,
                    block_hash,
                    status: BlockStatus::Failed,
                    translated_md: None,
                    unverified_reason: Some(err.message()),
                    cached: false,
                });
            }
        }
    }
}

fn finalize_results(blocks: Vec<BlockInput>, slots: Vec<Option<BlockResult>>) -> Vec<BlockResult> {
    blocks
        .into_iter()
        .zip(slots)
        .map(|(block, slot)| {
            slot.unwrap_or(BlockResult {
                id: block.id,
                block_hash: block.block_hash,
                status: BlockStatus::Failed,
                translated_md: None,
                unverified_reason: Some("translation did not complete".to_owned()),
                cached: false,
            })
        })
        .collect()
}

fn current_utc_day() -> i64 {
    Utc::now().timestamp().div_euclid(86_400)
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|d| i64::try_from(d.as_millis()).ok())
        .unwrap_or(0)
}
