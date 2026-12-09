//! HTTP routes for optional read-only English-to-Chinese document translation
//! and cache management (`POST /api/doc-translation/blocks`,
//! `DELETE /api/doc-translation/cache`, `GET /api/doc-translation/stats`).

use super::*;
use crate::config::schema::{DOC_TRANSLATION_DAILY_TOKEN_BUDGET, DOC_TRANSLATION_MAX_CONCURRENCY};
use crate::store::preferences::{DOC_TRANSLATION_SCOPE, DocTranslationPreferences};
use axum::{
    Extension, Json, Router,
    extract::{DefaultBodyLimit, Query, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
    routing::{delete, get, post},
};
use serde::Deserialize;
use serde_json::json;
use std::sync::Arc;

pub mod codex_transport;
pub mod openai_compat;
pub mod route;
pub mod service;
#[cfg(test)]
mod tests;
pub mod validator;

use route::RouteIdentity;
use service::{BlockInput, TranslationCoordinator};

const MAX_REQUEST_BYTES: usize = 256 * 1024;
const MAX_BLOCKS_PER_REQUEST: usize = 64;

pub fn routes() -> Router<Arc<AppState>> {
    let coordinator = Arc::new(TranslationCoordinator::default());
    Router::new()
        .route(
            "/api/doc-translation/blocks",
            post(translate_blocks).layer(DefaultBodyLimit::max(MAX_REQUEST_BYTES)),
        )
        .route("/api/doc-translation/cache", delete(clear_cache))
        .route("/api/doc-translation/stats", get(stats))
        .layer(Extension(coordinator))
}

#[derive(Deserialize)]
struct TranslateRequest {
    #[serde(default)]
    target_lang: Option<String>,
    blocks: Vec<BlockInput>,
}

#[derive(Deserialize)]
struct ClearCacheQuery {
    #[serde(default)]
    route_hash: Option<String>,
}

async fn load_preferences(state: &AppState, owner: &str) -> DocTranslationPreferences {
    let Some(store) = state.store.as_ref() else {
        return DocTranslationPreferences::default();
    };
    match store.preferences(owner, DOC_TRANSLATION_SCOPE).await {
        Ok(Some(prefs)) => DocTranslationPreferences::from_value(&prefs.values),
        _ => DocTranslationPreferences::default(),
    }
}

async fn translate_blocks(
    State(state): State<Arc<AppState>>,
    Extension(auth): Extension<AuthenticatedProductRequest>,
    Extension(coordinator): Extension<Arc<TranslationCoordinator>>,
    Json(req): Json<TranslateRequest>,
) -> Response {
    if req.blocks.len() > MAX_BLOCKS_PER_REQUEST {
        return (
            StatusCode::BAD_REQUEST,
            [(header::CACHE_CONTROL, "no-store")],
            Json(json!({
                "error": {
                    "code": "too_many_blocks",
                    "message": format!("at most {MAX_BLOCKS_PER_REQUEST} blocks per request")
                }
            })),
        )
            .into_response();
    }
    let prefs = load_preferences(&state, &auth.principal.user_id).await;
    let route = RouteIdentity::from_preferences(&prefs);
    if !prefs.enabled {
        return (
            StatusCode::OK,
            [(header::CACHE_CONTROL, "no-store")],
            Json(json!({
                "provider_model": route.provider_model_label(),
                "degraded_reason": "Document translation is disabled in Settings.",
                "results": [],
            })),
        )
            .into_response();
    }
    let target_lang = req
        .target_lang
        .filter(|l| !l.trim().is_empty())
        .unwrap_or_else(|| prefs.target_lang.clone());
    let cfg = state.service_config.current();
    let max_concurrency = usize::try_from(cfg.get(&DOC_TRANSLATION_MAX_CONCURRENCY)).unwrap_or(2);
    let daily_budget = cfg.get(&DOC_TRANSLATION_DAILY_TOKEN_BUDGET);

    let response = coordinator
        .translate_blocks(
            state.store.clone(),
            route,
            target_lang,
            req.blocks,
            max_concurrency,
            daily_budget,
        )
        .await;
    (
        StatusCode::OK,
        [(header::CACHE_CONTROL, "no-store")],
        Json(response),
    )
        .into_response()
}

async fn clear_cache(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<AuthenticatedProductRequest>,
    Query(query): Query<ClearCacheQuery>,
) -> Response {
    let Some(store) = state.store.as_ref() else {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            [(header::CACHE_CONTROL, "no-store")],
            Json(json!({"error": {"code": "store_unavailable"}})),
        )
            .into_response();
    };
    let deleted = match store
        .clear_doc_translation_cache(query.route_hash.as_deref())
        .await
    {
        Ok(n) => n,
        Err(_) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                [(header::CACHE_CONTROL, "no-store")],
                Json(json!({"error": {"code": "cache_clear_failed"}})),
            )
                .into_response();
        }
    };
    let stats = store.doc_translation_cache_stats().await.ok();
    (
        StatusCode::OK,
        [(header::CACHE_CONTROL, "no-store")],
        Json(json!({
            "deleted_rows": deleted,
            "stats": stats,
        })),
    )
        .into_response()
}

async fn stats(
    State(state): State<Arc<AppState>>,
    Extension(auth): Extension<AuthenticatedProductRequest>,
    Extension(coordinator): Extension<Arc<TranslationCoordinator>>,
) -> Response {
    let prefs = load_preferences(&state, &auth.principal.user_id).await;
    let route = RouteIdentity::from_preferences(&prefs);
    let cfg = state.service_config.current();
    let daily_budget = cfg.get(&DOC_TRANSLATION_DAILY_TOKEN_BUDGET);
    let used = coordinator.daily_tokens_used(&route.account_bucket());
    let cache_stats = match state.store.as_ref() {
        Some(store) => store.doc_translation_cache_stats().await.ok(),
        None => None,
    };
    (
        StatusCode::OK,
        [(header::CACHE_CONTROL, "no-store")],
        Json(json!({
            "enabled": prefs.enabled,
            "provider_model": route.provider_model_label(),
            "route_hash": route.route_hash(),
            "daily_tokens_used": used,
            "daily_token_budget": daily_budget,
            "stats": cache_stats,
        })),
    )
        .into_response()
}
