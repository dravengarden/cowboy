use super::codex_transport::{CodexAuthCheck, inspect_codex_auth_expiry, parse_translations_json};
use super::route::RouteIdentity;
use super::service::{
    BlockInput, BlockStatus, TranslateError, TranslationCoordinator, UpstreamBatchResult,
    UpstreamBoxFuture, UpstreamTranslator,
};
use super::validator::{ValidationOutcome, verify_translation};
use crate::store::Store;
use crate::store::preferences::DocTranslationPreferences;
use base64::Engine as _;
use serde_json::json;
use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use tokio::sync::Notify;

struct StubTranslator {
    calls: AtomicUsize,
    delay: Option<Arc<Notify>>,
    outputs: HashMap<String, String>,
    tokens: i64,
}

impl UpstreamTranslator for StubTranslator {
    fn translate(
        &self,
        _route: RouteIdentity,
        _target_lang: String,
        blocks: Vec<BlockInput>,
    ) -> UpstreamBoxFuture {
        self.calls.fetch_add(1, Ordering::SeqCst);
        let delay = self.delay.clone();
        let outputs = self.outputs.clone();
        let tokens = self.tokens;
        Box::pin(async move {
            if let Some(notify) = delay {
                notify.notified().await;
            }
            let mut map = HashMap::new();
            for block in blocks {
                if let Some(val) = outputs.get(&block.id) {
                    map.insert(block.id, val.clone());
                }
            }
            Ok(UpstreamBatchResult {
                translations: map,
                tokens_used: tokens,
            })
        })
    }
}

#[test]
fn validator_catches_inverted_rfc2119_and_mismatched_ids() {
    let en = "The adapter MUST NOT mutate `auth.json` for req-a1b2c3 (see https://example.com/spec).\n- Verified-by: `test:auth::no_refresh`";
    let bad_rfc = "适配器必须修改 `auth.json` 以满足 req-a1b2c3（见 https://example.com/spec）。\n- Verified-by: `test:auth::no_refresh`";
    assert!(matches!(
        verify_translation(en, bad_rfc),
        ValidationOutcome::Unverified(msg) if msg.contains("RFC 2119")
    ));

    let good = "适配器 MUST NOT 修改 `auth.json`（针对 req-a1b2c3，见 https://example.com/spec）。\n- Verified-by: `test:auth::no_refresh`";
    assert_eq!(verify_translation(en, good), ValidationOutcome::Verified);

    let bad_code = "适配器 MUST NOT 修改 `other.json`（针对 req-a1b2c3，见 https://example.com/spec）。\n- Verified-by: `test:auth::no_refresh`";
    assert!(matches!(
        verify_translation(en, bad_code),
        ValidationOutcome::Unverified(msg) if msg.contains("inline code")
    ));
}

#[test]
fn route_hash_isolates_same_model_across_endpoints() {
    let codex_prefs = DocTranslationPreferences {
        reasoning_effort: "none".to_owned(),
        ..DocTranslationPreferences::default()
    };
    let codex_route = RouteIdentity::from_preferences(&codex_prefs);
    // Codex subscription normalizes "none" -> "low" per probe gate.
    assert_eq!(codex_route.reasoning_effort, "low");

    let custom_prefs = DocTranslationPreferences {
        provider: "openai-compatible".to_owned(),
        model: "gpt-6-luna".to_owned(),
        reasoning_effort: "low".to_owned(),
        base_url: Some("https://proxy.example.invalid/v1".to_owned()),
        ..DocTranslationPreferences::default()
    };
    let custom_route = RouteIdentity::from_preferences(&custom_prefs);
    assert_ne!(codex_route.route_hash(), custom_route.route_hash());
    assert_ne!(
        codex_route.cache_key("hello", "zh-CN"),
        custom_route.cache_key("hello", "zh-CN")
    );
}

#[test]
fn codex_auth_precheck_fails_closed_on_expired_jwt_without_mutation() {
    let dir = tempfile::tempdir().unwrap();
    let auth_path = dir.path().join("auth.json");
    let header = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(r#"{"alg":"none"}"#);
    let payload = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(r#"{"exp":1700000000}"#);
    let jwt = format!("{header}.{payload}.sig");
    let body = serde_json::to_vec(&json!({
        "auth_mode": "chatgpt",
        "OPENAI_API_KEY": null,
        "tokens": { "access_token": jwt, "refresh_token": "fixture-refresh" }
    }))
    .unwrap();
    std::fs::write(&auth_path, &body).unwrap();

    assert!(matches!(
        inspect_codex_auth_expiry(&auth_path, 1_800_000_000),
        CodexAuthCheck::ExpiredOrMissing(_)
    ));
    assert_eq!(std::fs::read(&auth_path).unwrap(), body);
}

#[test]
fn parses_plain_and_fenced_translation_json() {
    let parsed = parse_translations_json(
        "```json\n{\"translations\":[{\"id\":\"b0\",\"translated_md\":\"你好\"}]}\n```",
    )
    .unwrap();
    assert_eq!(parsed.get("b0").map(String::as_str), Some("你好"));
}

#[tokio::test]
async fn unverified_blocks_are_not_cached_and_single_flight_dedupes() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::connect("sqlite::memory:", dir.path().join("artifacts"))
        .await
        .unwrap();
    store.migrate().await.unwrap();
    let gate = Arc::new(Notify::new());
    let mut outputs = HashMap::new();
    outputs.insert("b_ok".to_owned(), "客户端 MUST 保持只读。".to_owned());
    outputs.insert("b_bad".to_owned(), "客户端必须保持只读。".to_owned());

    let stub = Arc::new(StubTranslator {
        calls: AtomicUsize::new(0),
        delay: Some(Arc::clone(&gate)),
        outputs,
        tokens: 120,
    });
    let coordinator = Arc::new(TranslationCoordinator::with_upstream(stub.clone()));
    let route = RouteIdentity::from_preferences(&DocTranslationPreferences::default());
    let req_blocks = vec![
        BlockInput {
            id: "b_ok".to_owned(),
            block_hash: "h1".to_owned(),
            en_markdown: "Client MUST remain read-only.".to_owned(),
        },
        BlockInput {
            id: "b_bad".to_owned(),
            block_hash: "h2".to_owned(),
            en_markdown: "Client MUST NOT write files.".to_owned(),
        },
    ];

    let c1 = Arc::clone(&coordinator);
    let c2 = Arc::clone(&coordinator);
    let s1 = Some(store.clone());
    let s2 = Some(store.clone());
    let r1 = route.clone();
    let r2 = route.clone();
    let b1 = req_blocks.clone();
    let b2 = req_blocks.clone();

    let t1 = tokio::spawn(async move {
        c1.translate_blocks(s1, r1, "zh-CN".to_owned(), b1, 2, 10_000)
            .await
    });
    tokio::task::yield_now().await;
    let t2 = tokio::spawn(async move {
        c2.translate_blocks(s2, r2, "zh-CN".to_owned(), b2, 2, 10_000)
            .await
    });
    tokio::time::sleep(std::time::Duration::from_millis(25)).await;
    gate.notify_waiters();

    let (res1, res2) = tokio::join!(t1, t2);
    let res1 = res1.unwrap();
    let res2 = res2.unwrap();
    assert_eq!(stub.calls.load(Ordering::SeqCst), 1);
    assert_eq!(res1.results[0].status, BlockStatus::Verified);
    assert_eq!(res1.results[1].status, BlockStatus::Unverified);
    assert_eq!(res2.results[0].status, BlockStatus::Verified);
    assert_eq!(res2.results[1].status, BlockStatus::Unverified);

    // Only the verified block landed in persistent cache; unverified did not.
    let stats = store.doc_translation_cache_stats().await.unwrap();
    assert_eq!(stats.total_rows, 1);

    // Next request with budget 0 still serves cached verified block and fails uncached block.
    let res3 = coordinator
        .translate_blocks(
            Some(store.clone()),
            route,
            "zh-CN".to_owned(),
            req_blocks,
            2,
            0,
        )
        .await;
    assert_eq!(res3.results[0].status, BlockStatus::Verified);
    assert!(res3.results[0].cached);
    assert_eq!(res3.results[1].status, BlockStatus::Failed);
    assert_eq!(
        res3.degraded_reason.as_deref(),
        Some(TranslateError::DailyBudgetExceeded.degraded_code().unwrap())
    );
}

#[test]
fn disabled_preference_is_default_and_route_label_remains_stable() {
    let prefs = DocTranslationPreferences::default();
    assert!(!prefs.enabled);
    let route = RouteIdentity::from_preferences(&prefs);
    assert_eq!(route.provider_model_label(), "codex/gpt-6-luna:low");
}
