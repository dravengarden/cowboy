//! Messages an app asks to send (docs/widget-apps.md §7). The app's text is
//! shown to the person, labelled as written by the app; the confirmed send
//! carries its digest and is queued as the person's ordinary prompt. Like a
//! decision, it is recorded before it is queued, retried only while no stored
//! echo proves delivery, and re-queued after a Controller restart. One
//! confirmation (`occurrence`) is one message: two confirmed sends of the same
//! text are two prompts, a retried one is one.
use super::widget_interactions::{admissible, digest, refusal, require_person_caller, unavailable};
use super::*;
use crate::store::session_widgets::interactions::StoredInteraction;
use crate::store::session_widgets::order::OrderedWidgetWrite;
use crate::widgets::interactions;
use axum::Json;
use axum::extract::{Extension, Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse as _, Response};

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(in crate::server) struct AppMessageRequest {
    code_sha256: String,
    /// Host-owned id of one confirmation, kept across retries of that send.
    occurrence: String,
    text: String,
    /// The digest of the exact text the person confirmed; required.
    #[serde(default)]
    message_sha256: Option<String>,
    /// An `mcp_app` view's frame lease (docs/widget-apps-mcp.md §6).
    #[serde(default)]
    lease: Option<String>,
}

fn valid_occurrence(occurrence: &str) -> bool {
    (8..=64).contains(&occurrence.len())
        && occurrence
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}

/// Queue a recorded message again only while no stored echo proves its
/// delivery and the store confirms, against the generation this retry was
/// admitted under, that the record belongs to the current transcript. Runs
/// under the widget write order, which Clear also holds from its durable
/// commit to the Hub reset: a message recorded before a Clear keeps its
/// receipt and is never queued again into the new transcript.
async fn requeue_recorded(
    state: &AppState,
    store: &crate::store::Store,
    write: &OrderedWidgetWrite,
    cmid: &str,
    queue: impl FnOnce(),
) -> Option<Response> {
    let session_id = write.session_id();
    let Ok(deliverable) = store.widget_prompt_deliverable(write, cmid).await else {
        return Some(unavailable());
    };
    let Ok(echoed) = store.prompt_echoed(session_id, cmid).await else {
        return Some(unavailable());
    };
    if !echoed && deliverable && admissible(state, session_id).is_ok() {
        queue();
    }
    None
}

/// While `widgets.html_apps` is off an `html_app` sends nothing new, like
/// its publish and update (docs/widget-html.md §12.4): a definite refusal
/// the Web treats as final. A recorded occurrence still answers from its
/// record first, so a send confirmed while the setting was on keeps its
/// receipt.
fn html_send_refusal(
    enabled: bool,
    document: &Value,
    node_id: &str,
) -> Option<(StatusCode, &'static str, &'static str)> {
    (!enabled && interactions::is_html_app(document, node_id)).then_some((
        StatusCode::CONFLICT,
        "html_apps_disabled",
        crate::widgets::html::DISABLED,
    ))
}

/// [`html_send_refusal`] under the setting in force, as a response.
fn html_send_refused(state: &AppState, document: &Value, node_id: &str) -> Option<Response> {
    let enabled = crate::widgets::html::enabled(&state.service_config);
    html_send_refusal(enabled, document, node_id)
        .map(|(status, code, message)| refusal(status, code, json!({"message": message})))
}

/// `POST /api/sessions/{id}/widgets/{widget_id}/apps/{node_id}/messages`.
pub(in crate::server) async fn api_widget_app_message(
    State(state): State<Arc<AppState>>,
    Extension(authenticated): Extension<super::super::AuthenticatedProductRequest>,
    Path((session_id, widget_id, node_id)): Path<(String, String, String)>,
    Json(request): Json<AppMessageRequest>,
) -> Response {
    if let Err(response) = require_person_caller(&authenticated.caller) {
        return response;
    }
    if !valid_occurrence(&request.occurrence) {
        return refusal(StatusCode::BAD_REQUEST, "invalid_occurrence", json!({}));
    }
    let Some(store) = state.store.as_ref() else {
        return unavailable();
    };
    // The text never leaves the device before the person confirms it: there
    // is no preview round-trip, and a send must carry the digest of the text
    // the person saw (docs/widget-apps.md §7).
    let Some(confirmed) = request.message_sha256.as_deref() else {
        return refusal(StatusCode::BAD_REQUEST, "confirmation_required", json!({}));
    };
    if confirmed != digest(&request.text) {
        return refusal(StatusCode::CONFLICT, "changed", json!({}));
    }
    // Admitted now: a Clear after this point refuses the record and every
    // queueing of it.
    let Ok(admission) = store.admit_widget_write(&session_id).await else {
        return unavailable();
    };
    let write = store.order_widget_write(&admission).await;
    let cmid = interactions::app_message_cmid(
        &session_id,
        &widget_id,
        &node_id,
        &request.code_sha256,
        &request.occurrence,
    );
    let queue = || {
        state.hub.submit(
            &session_id,
            request.text.clone(),
            Vec::new(),
            Some(cmid.clone()),
            &authenticated.caller,
        );
    };
    let sent = || {
        (
            StatusCode::OK,
            Json(json!({"status": "sent", "cmid": cmid, "message": request.text})),
        )
            .into_response()
    };
    // A recorded occurrence answers from its record before any eligibility
    // check: a retry after a lost response must not turn into `closed`,
    // `app_updated` or `session_unavailable` because things moved on since.
    // A recorded message is the Controller's to deliver: it is re-queued
    // here when the session admits prompts, and otherwise stays queued in
    // the Hub or is re-queued by startup recovery.
    match store.widget_interaction(&session_id, &cmid).await {
        Ok(Some(existing)) if existing.message != request.text => {
            return refusal(StatusCode::CONFLICT, "occurrence_reused", json!({}));
        }
        Ok(Some(_)) => {
            if let Some(response) = requeue_recorded(&state, store, &write, &cmid, queue).await {
                return response;
            }
            return sent();
        }
        Ok(None) => {}
        Err(_) => return unavailable(),
    }
    if let Err((status, code)) = admissible(&state, &session_id) {
        return refusal(status, code, json!({}));
    }
    let widget = match store.session_widget(&session_id, &widget_id).await {
        Ok(Some(widget)) => widget,
        Ok(None) => return refusal(StatusCode::NOT_FOUND, "unknown_widget", json!({})),
        Err(_) => return unavailable(),
    };
    if widget.closed {
        return refusal(StatusCode::CONFLICT, "closed", json!({}));
    }
    if let Some(response) = html_send_refused(&state, &widget.document, &node_id) {
        return response;
    }
    let message = match interactions::app_message(
        &widget.document,
        &node_id,
        &request.code_sha256,
        &request.text,
    ) {
        Ok(message) => message,
        Err(refused) => {
            let status = if refused.code == "app_updated" {
                StatusCode::CONFLICT
            } else {
                StatusCode::UNPROCESSABLE_ENTITY
            };
            return refusal(status, refused.code, json!({"message": refused.message}));
        }
    };
    // A signed view sends only under a live lease of that view whose grant
    // includes `message`; agent-written apps need none.
    if let Some(node) = interactions::mcp_app_ref(&widget.document, &node_id) {
        let allowed = match request.lease.as_deref() {
            Some(lease) => {
                super::super::mcp_bindings::apps_bridge::message_allowed(
                    &state,
                    &session_id,
                    lease,
                    &widget_id,
                    &node,
                )
                .await
            }
            None => Err("lease_ended"),
        };
        if let Err(code) = allowed {
            return refusal(StatusCode::CONFLICT, code, json!({}));
        }
    }
    let record = StoredInteraction {
        cmid: cmid.clone(),
        revision: widget.revision,
        node_id: node_id.clone(),
        group_key: message.group_key,
        signature: message.signature,
        labels: Vec::new(),
        message: request.text.clone(),
        created_at_ms: chrono::Utc::now().timestamp_millis(),
    };
    let updated = match store
        .record_widget_interaction(&write, &widget_id, &record)
        .await
    {
        Ok(Some(updated)) => updated,
        Ok(None) => return refusal(StatusCode::CONFLICT, "cleared", json!({})),
        Err(error) => {
            tracing::warn!(session = %session_id, %error, "widget app message record failed");
            return unavailable();
        }
    };
    queue();
    let decided = super::widget_interactions::decided(store, &session_id, &updated).await;
    super::widgets::push(&state, &write, &updated, "app_message", decided);
    sent()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn document(kind: &str) -> Value {
        let node = if kind == "html_app" {
            json!({"type":"html_app","id":"proto","title":"P","fallback":"f",
                   "html":{"sha256":"a".repeat(64),"bytes":10,"version":1}})
        } else {
            json!({"type":"app","id":"proto","title":"P","fallback":"f","code":"x"})
        };
        json!({"title":"T","root":node})
    }

    /// Owner direction (docs/widget-html.md §12.4): with `widgets.html_apps`
    /// off, an `html_app` send is refused as `html_apps_disabled`; with it on,
    /// and for every other app kind, the ordinary checks decide.
    #[test]
    fn html_app_sends_are_refused_only_while_html_apps_are_off() {
        let html = document("html_app");
        let (status, code, message) =
            html_send_refusal(false, &html, "proto").expect("refused while off");
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(code, "html_apps_disabled");
        assert_eq!(message, crate::widgets::html::DISABLED);
        assert_eq!(html_send_refusal(true, &html, "proto"), None);
        assert_eq!(html_send_refusal(false, &document("app"), "proto"), None);
        assert_eq!(html_send_refusal(false, &html, "other"), None);
    }
}
