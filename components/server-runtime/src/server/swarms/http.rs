//! Owner-facing HTTP REST routes for Stage 3 Cowboy-Hosted Swarm
//! (`docs/antigravity-stage3-swarm-design.md` §7.2).
//!
//! All `/api/sessions/{id}/swarm*` routes are authorized by
//! `http_policy::authorize_session_route` (`ProductSessionSee` for GET,
//! `ProductSessionMutate` for POST). Member control endpoints address
//! immutable `{member_id}` rather than mutable display names.

use std::sync::Arc;

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::json;

use super::super::AppState;
use super::{
    PostMessageRequest, ReadBoardRequest, SwarmError, close_swarm, owner_post_message,
    resume_swarm_member, stop_swarm_member, swarm_kill, swarm_read, swarm_status,
};

fn error_response(err: SwarmError) -> Response {
    let status = match err.code {
        "session_not_found" | "swarm_not_found" | "member_not_found" => StatusCode::NOT_FOUND,
        "permission_denied" => StatusCode::FORBIDDEN,
        "invalid_argument" | "invalid_channel" | "invalid_name" | "invalid_model" => {
            StatusCode::BAD_REQUEST
        }
        "storage_unavailable" | "swarm_unavailable" => StatusCode::SERVICE_UNAVAILABLE,
        _ => StatusCode::CONFLICT,
    };
    (
        status,
        Json(json!({"error": {"code": err.code, "message": err.message}})),
    )
        .into_response()
}

/// `GET /api/sessions/{id}/swarm` — full Swarm overview, roster, tasks, and cursors.
async fn api_get_swarm(
    State(state): State<Arc<AppState>>,
    Path(session_id): Path<String>,
) -> Response {
    match swarm_status(&state, &session_id).await {
        Ok(view) => Json(view).into_response(),
        Err(err) => error_response(err),
    }
}

#[derive(Deserialize)]
struct MessagesQuery {
    #[serde(default)]
    channel: Option<String>,
    #[serde(default)]
    since: Option<i64>,
    #[serde(default)]
    limit: Option<i64>,
}

/// `GET /api/sessions/{id}/swarm/messages` — read-only board messages (`peek: true`
/// so Owner viewing the Tasks Pane never advances the Coordinator's read cursor!).
async fn api_get_messages(
    State(state): State<Arc<AppState>>,
    Path(session_id): Path<String>,
    Query(query): Query<MessagesQuery>,
) -> Response {
    let req = ReadBoardRequest {
        channel: query.channel,
        since: query.since,
        limit: query.limit,
        peek: true,
    };
    match swarm_read(&state, &session_id, req).await {
        Ok(out) => Json(json!({
            "messages": out.messages,
            "effective_since": out.effective_since,
            "highest_returned_seq": out.highest_returned_seq,
        }))
        .into_response(),
        Err(err) => error_response(err),
    }
}

/// `POST /api/sessions/{id}/swarm/messages` — Owner posts to the Swarm board
/// (`clear_held_on_targets = true` so directly `@mention`ing a held worker resumes it).
async fn api_post_message(
    State(state): State<Arc<AppState>>,
    Path(session_id): Path<String>,
    Json(req): Json<PostMessageRequest>,
) -> Response {
    match owner_post_message(&state, &session_id, req).await {
        Ok(out) => Json(json!({
            "message": out.message,
            "replayed": out.replayed,
        }))
        .into_response(),
        Err(err) => error_response(err),
    }
}

/// `POST /api/sessions/{id}/swarm/members/{member_id}/stop` — hold member & cancel turn.
async fn api_stop_member(
    State(state): State<Arc<AppState>>,
    Path((session_id, member_id)): Path<(String, String)>,
) -> Response {
    match stop_swarm_member(&state, &session_id, &member_id).await {
        Ok(member) => Json(json!({"member": member})).into_response(),
        Err(err) => error_response(err),
    }
}

/// `POST /api/sessions/{id}/swarm/members/{member_id}/resume` — clear hold & wake if unread.
async fn api_resume_member(
    State(state): State<Arc<AppState>>,
    Path((session_id, member_id)): Path<(String, String)>,
) -> Response {
    match resume_swarm_member(&state, &session_id, &member_id).await {
        Ok(member) => Json(json!({"member": member})).into_response(),
        Err(err) => error_response(err),
    }
}

/// `POST /api/sessions/{id}/swarm/members/{member_id}/kill` — stop & confirm cleanup.
async fn api_kill_member(
    State(state): State<Arc<AppState>>,
    Path((session_id, member_id)): Path<(String, String)>,
) -> Response {
    match swarm_kill(&state, &session_id, &member_id).await {
        Ok(member) => Json(json!({"member": member})).into_response(),
        Err(err) => error_response(err),
    }
}

/// `POST /api/sessions/{id}/swarm/close` — close active Swarm and clean up all members.
async fn api_close_swarm(
    State(state): State<Arc<AppState>>,
    Path(session_id): Path<String>,
) -> Response {
    match close_swarm(&state, &session_id).await {
        Ok(swarm) => Json(json!({"swarm": swarm})).into_response(),
        Err(err) => error_response(err),
    }
}

pub fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/sessions/{id}/swarm", get(api_get_swarm))
        .route(
            "/api/sessions/{id}/swarm/messages",
            get(api_get_messages).post(api_post_message),
        )
        .route(
            "/api/sessions/{id}/swarm/members/{member_id}/stop",
            post(api_stop_member),
        )
        .route(
            "/api/sessions/{id}/swarm/members/{member_id}/resume",
            post(api_resume_member),
        )
        .route(
            "/api/sessions/{id}/swarm/members/{member_id}/kill",
            post(api_kill_member),
        )
        .route("/api/sessions/{id}/swarm/close", post(api_close_swarm))
}
