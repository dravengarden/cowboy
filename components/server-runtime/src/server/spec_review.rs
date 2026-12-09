//! Controller-only Spec Inspection, over the existing finite Session Code read
//! authority. The only mutation is the Controller's session pin; no repository
//! path is ever a write target or an evaluator working directory.

use super::{CodeState, code_reads, no_store_json};
use axum::{
    Extension, Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, put},
};
use serde::Deserialize;
use std::sync::Arc;

mod bundle;
mod history;
mod model;
mod pins;
mod read;
#[cfg(test)]
mod tests;
mod vasco;

use model::{BlobResponse, Inspection, valid_change_id};
use read::{ReadError, Reader};

struct Service {
    pins: pins::SpecPinStore,
    vasco: vasco::Vasco,
}

impl Default for Service {
    fn default() -> Self {
        Self {
            pins: Default::default(),
            vasco: vasco::Vasco::discover(),
        }
    }
}

/// One service per Controller route table, shared by all devices. Keep its
/// cache and the transitional pin store out of Machine and Code wire state.
pub fn routes() -> Router<Arc<CodeState>> {
    service_routes(Arc::new(Service::default()))
}

fn service_routes(service: Arc<Service>) -> Router<Arc<CodeState>> {
    Router::new()
        .route("/api/sessions/{id}/specs", get(list))
        .route("/api/sessions/{id}/specs/file", get(file))
        .route("/api/sessions/{id}/specs/blob/{oid}", get(blob))
        .route("/api/sessions/{id}/specs/pin", put(pin))
        .layer(Extension(service))
}

async fn list(
    State(state): State<Arc<CodeState>>,
    Extension(service): Extension<Arc<Service>>,
    authority: code_reads::Authority,
    Path(id): Path<String>,
) -> Response {
    if state.hub.session_code_scope(&id).is_none() {
        return ReadError::NotFound.into_response();
    }
    let session_id = id.as_str();
    code_reads::scoped(authority, session_id, |context| async move {
        let pinned = match service.pins.get(state.store.as_ref(), session_id).await {
            Ok(pin) => pin,
            Err(_) => return pin_unavailable(),
        };
        let mut inspection = Inspection::new(pinned);
        match Reader::new(&state, &context) {
            Ok(reader) => inspect(&service.vasco, &reader, session_id, &mut inspection).await,
            Err(error) => inspection.diagnose(error.message()),
        }
        no_store_json(StatusCode::OK, inspection)
    })
    .await
}

async fn inspect(vasco: &vasco::Vasco, reader: &Reader<'_>, id: &str, inspection: &mut Inspection) {
    let inventory = match bundle::inventory(reader, vasco, id).await {
        Ok(inventory) => inventory,
        Err(error) => {
            inspection.diagnose(error);
            return;
        }
    };
    inspection.vasco_version = inventory.vasco_version;
    inspection.available = inventory.evaluation.is_some();
    for diagnostic in inventory.diagnostics {
        inspection.diagnose(diagnostic);
    }
    if let Some(evaluation) = inventory.evaluation {
        inspection.active_changes = evaluation.status.clone();
        inspection.worktree_changes = evaluation
            .status
            .iter()
            .filter(|change| change.touched)
            .cloned()
            .collect();
        inspection.living_specs = evaluation.living_specs();
        if inspection.active_spec_id.is_none() {
            inspection.active_spec_id = inspection
                .worktree_changes
                .first()
                .map(|change| change.id.clone());
        }
    }
    // An invalid or byte-capped package still exists. Do not substitute an old
    // archive merely because Vasco could not evaluate its current contents.
    if let Some(pin) = inspection.pinned_spec_id.clone()
        && !inventory.present_changes.contains(&pin)
    {
        // A pin can name an ID that never existed. Bound the history lookup
        // as well as its number of Repository pages.
        let lookup = tokio::time::timeout(
            std::time::Duration::from_secs(10),
            history::closed_snapshot(reader, &pin, inventory.head.as_deref()),
        )
        .await;
        match lookup {
            Ok(Ok(Some(snapshot))) => {
                inspection.available = true;
                inspection.closed_snapshot = Some(snapshot);
            }
            Ok(Ok(None)) => {
                inspection.diagnose("Pinned spec is absent from this Session's history")
            }
            Ok(Err(error)) => inspection.diagnose(error),
            Err(_) => inspection.diagnose("Closing commit lookup timed out"),
        }
    }
}

#[derive(Deserialize)]
struct FileQuery {
    path: String,
}

async fn file(
    State(state): State<Arc<CodeState>>,
    Extension(service): Extension<Arc<Service>>,
    authority: code_reads::Authority,
    Path(id): Path<String>,
    Query(query): Query<FileQuery>,
) -> Response {
    if !read::clean_path(&query.path) {
        return ReadError::InvalidPath.into_response();
    }
    if state.hub.session_code_scope(&id).is_none() {
        return ReadError::NotFound.into_response();
    }
    let session_id = id.as_str();
    code_reads::scoped(authority, session_id, |context| async move {
        let result = async {
            let reader = Reader::new(&state, &context)?;
            bundle::spec_file(&reader, &service.vasco, session_id, query.path).await
        }
        .await;
        match result {
            Ok(file) => no_store_json(StatusCode::OK, file),
            Err(error) => error.into_response(),
        }
    })
    .await
}

async fn blob(
    State(state): State<Arc<CodeState>>,
    authority: code_reads::Authority,
    Path((id, oid)): Path<(String, String)>,
) -> Response {
    if !read::full_oid(&oid) {
        return ReadError::InvalidPath.into_response();
    }
    if state.hub.session_code_scope(&id).is_none() {
        return ReadError::NotFound.into_response();
    }
    let session_id = id.as_str();
    code_reads::scoped(authority, session_id, |context| async move {
        let result = async { Reader::new(&state, &context)?.blob(&oid).await }.await;
        match result {
            Ok(text) => no_store_json(
                StatusCode::OK,
                BlobResponse {
                    oid,
                    text,
                    truncated: false,
                },
            ),
            Err(ReadError::TooLarge) => no_store_json(
                StatusCode::OK,
                BlobResponse {
                    oid,
                    text: String::new(),
                    truncated: true,
                },
            ),
            Err(error) => error.into_response(),
        }
    })
    .await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PinRequest {
    active_spec_id: Option<String>,
}

async fn pin(
    State(state): State<Arc<CodeState>>,
    Extension(service): Extension<Arc<Service>>,
    authenticated: Option<Extension<super::AuthenticatedProductRequest>>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(request): Json<PinRequest>,
) -> Response {
    // Pins may be changed while the Machine is offline. This is a session
    // metadata mutation, not a Code read, so use the original product
    // credential and the normal session-mutation policy.
    use cowboy_server_auth::server::product_continuation::ProductContinuation;
    let auth = super::ProductRequestAuth::from(state.as_ref());
    let Ok(credential) = ProductContinuation::capture(
        auth,
        authenticated.as_ref().map(|Extension(value)| value),
        &headers,
    ) else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    let Some(principal) = credential
        .current(super::ProductRequestAuth::from(state.as_ref()))
        .await
    else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    let Some(info) = state.hub.session_info(&id) else {
        return ReadError::NotFound.into_response();
    };
    if !super::principal_can_see_session_meta(&principal, &info.meta) {
        return ReadError::NotFound.into_response();
    }
    if !principal.can_mutate(info.meta.owner_user_id.as_deref()) {
        return StatusCode::FORBIDDEN.into_response();
    }
    if request
        .active_spec_id
        .as_deref()
        .is_some_and(|id| !valid_change_id(id))
    {
        return ReadError::InvalidPath.into_response();
    }
    match service
        .pins
        .set(state.store.as_ref(), &id, request.active_spec_id.clone())
        .await
    {
        Ok(()) => no_store_json(
            StatusCode::OK,
            serde_json::json!({
                "pinned_spec_id": request.active_spec_id,
                "active_spec_id": request.active_spec_id,
            }),
        ),
        Err(_) => pin_unavailable(),
    }
}

fn pin_unavailable() -> Response {
    no_store_json(
        StatusCode::SERVICE_UNAVAILABLE,
        serde_json::json!({"error": "Spec pin store unavailable"}),
    )
}
