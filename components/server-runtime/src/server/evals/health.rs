//! Operator diagnostics for the Controller fact ledger.

use std::{sync::Arc, time::Duration};

use serde_json::{Value, json};

use crate::server::{
    AppState, AuthenticatedProductRequest, Extension, HeaderMap, IntoResponse, Json, Response,
    State, StatusCode, Uri, header, require_admin_role,
};
use crate::store::eval_facts::{
    EVAL_HOUR_MS, EvalHealthCounts, EvalsMode,
    capture::{CaptureCounts, capture_counts},
};

static LEDGER_READ: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);

pub(super) async fn run(state: Arc<AppState>) {
    // The capture collector and projectors write their own health evidence.
    let mut shutdown = state.shutdown.clone();
    let _ = shutdown.wait_for(|stopping| *stopping).await;
}

pub async fn api_evals_health(
    State(state): State<Arc<AppState>>,
    authenticated: Option<Extension<AuthenticatedProductRequest>>,
    headers: HeaderMap,
    uri: Uri,
) -> Response {
    let authorization = match authenticated {
        Some(Extension(auth)) => auth
            .principal
            .can_reorder()
            .then_some(())
            .ok_or(StatusCode::FORBIDDEN),
        None => {
            require_admin_role(&state.hub, &headers, crate::admin::AdminRole::Operator).map(|_| ())
        }
    };
    if let Err(status) = authorization {
        return status.into_response();
    }
    let mut response = read(&state, &uri).await;
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("no-store"),
    );
    response
}

async fn read(state: &AppState, uri: &Uri) -> Response {
    if uri.query().is_some_and(|query| !query.is_empty()) {
        return error(
            StatusCode::BAD_REQUEST,
            "evals.health accepts no query parameters",
        );
    }
    let Some(store) = &state.store else {
        return error(StatusCode::SERVICE_UNAVAILABLE, "store_unavailable");
    };
    let now = chrono::Utc::now().timestamp_millis();
    let mode = store.evals_mode();
    let counts = if mode.enabled() {
        let Ok(_permit) = LEDGER_READ.try_acquire() else {
            let mut response = error(
                StatusCode::TOO_MANY_REQUESTS,
                cowboy::analytical_query::BUSY_ERROR,
            );
            response.headers_mut().insert(
                header::RETRY_AFTER,
                axum::http::HeaderValue::from_static("2"),
            );
            return response;
        };
        match tokio::time::timeout(
            Duration::from_secs(5),
            store.eval_health_counts(now - 24 * EVAL_HOUR_MS),
        )
        .await
        {
            Ok(Ok(counts)) => counts,
            Ok(Err(error)) => {
                tracing::warn!(%error, "eval health ledger read failed");
                return self::error(StatusCode::SERVICE_UNAVAILABLE, "store_unavailable");
            }
            Err(_) => return error(StatusCode::SERVICE_UNAVAILABLE, "timeout"),
        }
    } else {
        EvalHealthCounts {
            backend: if store.postgres_pool().is_some() {
                "postgres"
            } else {
                "sqlite"
            },
            ..EvalHealthCounts::default()
        }
    };
    Json(health_body(mode, counts, capture_counts(), now)).into_response()
}

fn error(status: StatusCode, code: &'static str) -> Response {
    (status, Json(json!({ "error": code }))).into_response()
}

fn health_body(
    mode: EvalsMode,
    counts: EvalHealthCounts,
    totals: CaptureCounts,
    now: i64,
) -> Value {
    let projectors: Vec<_> = counts
        .projectors
        .into_iter()
        .map(|(family, row)| {
            json!({
                "family": family,
                "cursor_age_ms": now.saturating_sub(row.updated_at_ms).max(0),
                "rows_projected": row.rows_projected,
                "last_error_code": row.last_error_code.map(|code| code.as_str()),
            })
        })
        .collect();
    let facts: Vec<_> = counts
        .facts
        .into_iter()
        .map(|(family, rows)| json!({ "family": family.as_str(), "rows": rows }))
        .collect();
    json!({
        "schema": "matrix.evals.health/v1",
        "resolved_query": {},
        "mode": mode.as_str(),
        "ledger": {"backend": counts.backend, "rows": counts.rows, "bytes": counts.bytes},
        "capture": {
            "emitted_total": totals.emitted,
            "dropped_total": totals.dropped,
            "emitted_24h": counts.emitted,
            "dropped_24h": counts.dropped,
        },
        "projectors": projectors,
        "facts_24h": facts,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::eval_facts::{EvalProjectorError, EvalProjectorState, Family};

    #[test]
    fn evals_health_projects_bounded_diagnostics_without_cursors() {
        let counts = EvalHealthCounts {
            backend: "postgres",
            rows: 12,
            emitted: 4,
            dropped: 1,
            projectors: [(
                "turn".into(),
                EvalProjectorState {
                    cursor: json!({"private": "checkpoint"}),
                    rows_projected: 3,
                    last_error_code: Some(EvalProjectorError::SourceDecode),
                    updated_at_ms: 99,
                },
            )]
            .into(),
            facts: [(Family::Turn, 7)].into(),
            ..EvalHealthCounts::default()
        };
        assert_eq!(
            health_body(
                EvalsMode::Monitor,
                counts,
                CaptureCounts {
                    emitted: 5,
                    dropped: 2
                },
                100
            ),
            json!({
                "schema": "matrix.evals.health/v1",
                "resolved_query": {},
                "mode": "monitor",
                "ledger": {"backend":"postgres","rows":12,"bytes":null},
                "capture": {"emitted_total":5,"dropped_total":2,"emitted_24h":4,"dropped_24h":1},
                "projectors": [{"family":"turn","cursor_age_ms":1,"rows_projected":3,"last_error_code":"source_decode"}],
                "facts_24h": [{"family":"turn","rows":7}],
            })
        );
    }
}
