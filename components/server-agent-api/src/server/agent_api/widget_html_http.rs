//! Web reads of an `html_app` widget's versions (docs/widget-html.md §4.3).
//! The route layer has already authorized the session for this person. The
//! source is data here: it is served as an attachment of `text/plain` under
//! the untrusted-bytes policy, never as `text/html` from Cowboy's origin, and
//! never cached. The scripted and static renders have their own routes.
use super::*;
use crate::artifacts::PrivateKind;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse as _, Response};

fn not_found() -> Response {
    StatusCode::NOT_FOUND.into_response()
}

/// Headers of every byte this module serves.
#[must_use]
pub fn untrusted_text(bytes: Vec<u8>, content_type: &'static str) -> Response {
    let mut response = bytes.into_response();
    let headers = response.headers_mut();
    for (name, value) in [
        (header::CONTENT_TYPE, content_type),
        (header::CONTENT_DISPOSITION, "attachment"),
        (header::CACHE_CONTROL, "no-store"),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (
            header::CONTENT_SECURITY_POLICY,
            crate::server::web_security::UNTRUSTED_BYTES_CSP,
        ),
        (header::REFERRER_POLICY, "no-referrer"),
        (
            header::HeaderName::from_static("cross-origin-resource-policy"),
            "same-origin",
        ),
    ] {
        headers.insert(name, HeaderValue::from_static(value));
    }
    response
}

fn version_number(text: &str) -> Option<i64> {
    (!text.is_empty() && text.len() <= 10 && text.bytes().all(|byte| byte.is_ascii_digit()))
        .then(|| text.parse::<i64>().ok())
        .flatten()
        .filter(|version| *version > 0)
}

async fn retained(
    state: &AppState,
    session_id: &str,
    widget_id: &str,
    version: &str,
) -> Option<crate::store::session_widgets::html_versions::HtmlVersion> {
    let store = state.store.as_ref()?;
    let version = version_number(version)?;
    // A cleared widget is gone, whatever rows a race left behind.
    store
        .session_widget(session_id, widget_id)
        .await
        .ok()
        .flatten()?;
    store
        .session_widget_html_version(session_id, widget_id, version)
        .await
        .ok()
        .flatten()
}

/// `GET /api/sessions/{id}/widgets/{widget_id}/html/{version}`: the source.
pub(in crate::server) async fn api_widget_html_source(
    State(state): State<Arc<AppState>>,
    Path((session_id, widget_id, version)): Path<(String, String, String)>,
) -> Response {
    let Some(version) = retained(&state, &session_id, &widget_id, &version).await else {
        return not_found();
    };
    let Some(store) = state.store.as_ref() else {
        return not_found();
    };
    let sha256 = version.html_sha256.clone();
    let store = store.clone();
    match tokio::task::spawn_blocking(move || super::widget_html::version_bytes(&store, &sha256))
        .await
    {
        Ok(Some(bytes)) => untrusted_text(bytes, "text/plain; charset=utf-8"),
        _ => not_found(),
    }
}

/// `GET /api/sessions/{id}/widgets/{widget_id}/html/{version}/frame.css`:
/// the design-pack frame CSS captured for that version (§7.3), if any.
pub(in crate::server) async fn api_widget_html_frame_css(
    State(state): State<Arc<AppState>>,
    Path((session_id, widget_id, version)): Path<(String, String, String)>,
) -> Response {
    let Some(version) = retained(&state, &session_id, &widget_id, &version).await else {
        return not_found();
    };
    let Some(store) = state.store.as_ref() else {
        return not_found();
    };
    let Some(sha256) = version
        .design
        .as_ref()
        .and_then(|design| design.pointer("/frame_css/sha256"))
        .and_then(Value::as_str)
        .map(str::to_owned)
    else {
        return not_found();
    };
    let Some(path) = store.artifacts().private_path(&sha256, PrivateKind::Css) else {
        return not_found();
    };
    match tokio::fs::read(path).await {
        Ok(bytes) => {
            use sha2::{Digest as _, Sha256};
            if format!("{:x}", Sha256::digest(&bytes)) != sha256 {
                return not_found();
            }
            untrusted_text(bytes, "text/plain; charset=utf-8")
        }
        Err(_) => not_found(),
    }
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(in crate::server) struct DiffQuery {
    from: String,
    to: String,
}

/// `GET /api/sessions/{id}/widgets/{widget_id}/html/diff?from=&to=`: a line
/// diff of two retained versions, bounded to 2,000 hunks. The diff engine is
/// chosen with the versions UI (§12 step 5); until then the route answers
/// for existing versions with `501 diff_unavailable`.
pub(in crate::server) async fn api_widget_html_diff(
    State(state): State<Arc<AppState>>,
    Path((session_id, widget_id)): Path<(String, String)>,
    Query(query): Query<DiffQuery>,
) -> Response {
    for version in [&query.from, &query.to] {
        if retained(&state, &session_id, &widget_id, version)
            .await
            .is_none()
        {
            return not_found();
        }
    }
    let mut response = (
        StatusCode::NOT_IMPLEMENTED,
        axum::Json(json!({"error":"diff_unavailable"})),
    )
        .into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sources_are_never_documents_of_this_origin() {
        let response = untrusted_text(
            b"<!doctype html><script>x</script>".to_vec(),
            "text/plain; charset=utf-8",
        );
        let headers = response.headers();
        assert_eq!(headers[header::CONTENT_TYPE], "text/plain; charset=utf-8");
        assert_eq!(headers[header::CONTENT_DISPOSITION], "attachment");
        assert_eq!(headers[header::CACHE_CONTROL], "no-store");
        assert_eq!(headers[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
        assert_eq!(
            headers[header::CONTENT_SECURITY_POLICY],
            "default-src 'none'; sandbox"
        );
    }

    #[test]
    fn versions_are_positive_decimal_numbers() {
        assert_eq!(version_number("12"), Some(12));
        for bad in ["0", "", "-1", "1.html", "01x", "99999999999", "+1"] {
            assert_eq!(version_number(bad), None, "{bad}");
        }
    }
}
