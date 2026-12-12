use super::*;
use axum::extract::OriginalUri;
use cowboy::observability_overview::PrincipalScope;
use cowboy::performance_query::{Error, MAX_QUERY_BYTES, Query as PerfQuery, Sources};

pub async fn api_observability_perf(
    State(state): State<Arc<AppState>>,
    authenticated: Option<Extension<AuthenticatedProductRequest>>,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
) -> Response {
    let (scope, caller) = match authority(&state, authenticated.as_ref(), &headers) {
        Ok(authority) => authority,
        Err(status) => return no_store(status.into_response()),
    };
    if uri
        .query()
        .is_some_and(|query| query.len() > MAX_QUERY_BYTES)
    {
        return analytical_bad_request("Trace/Perf query exceeds 2048 encoded bytes");
    }
    let Ok(Query(query)) = Query::<PerfQuery>::try_from_uri(&uri) else {
        return analytical_bad_request("invalid Trace/Perf fields; use diagnostics.perf discovery");
    };
    let sources = Sources {
        frontend: state.frontend_performance_store.clone(),
        frontend_pilot_scope: crate::config::schema::frontend_performance_scope(
            &state.service_config,
        ),
        logs: state.logs_dir.clone(),
        ui_logs: state.ui_logs.clone(),
        store: state.store.clone(),
        hub: state.hub.clone(),
        connected_machines: state.machine_control.connected_machine_ids(),
    };
    let result = state
        .performance_reader
        .read(sources, scope, caller.clone(), query)
        .await;
    if !authority(&state, authenticated.as_ref(), &headers)
        .is_ok_and(|(_, current)| current == caller)
    {
        return no_store(StatusCode::FORBIDDEN.into_response());
    }
    no_store(match result {
        Ok(page) => Json(&*page).into_response(),
        Err(error) => response_error(error),
    })
}

fn authority(
    state: &AppState,
    authenticated: Option<&Extension<AuthenticatedProductRequest>>,
    headers: &HeaderMap,
) -> Result<(PrincipalScope, String), StatusCode> {
    if let Some(Extension(auth)) = authenticated {
        if !auth.principal.can_reorder()
            || auth.permissions.as_ref().is_some_and(|permissions| {
                !permissions.current(&state.hub, &auth.principal.username)
            })
        {
            return Err(StatusCode::FORBIDDEN);
        }
        let scope = if state.product_auth_enabled {
            PrincipalScope::Product(auth.principal.user_id.clone())
        } else {
            PrincipalScope::All
        };
        return Ok((scope, format!("product:{}", auth.principal.user_id)));
    }
    let admin = require_admin_role(&state.hub, headers, crate::admin::AdminRole::Operator)?;
    Ok((PrincipalScope::All, format!("admin:{}", admin.account)))
}

fn response_error(error: Error) -> Response {
    let (status, code) = match error {
        Error::Invalid(_) => (StatusCode::BAD_REQUEST, "invalid_argument"),
        Error::Busy => (StatusCode::TOO_MANY_REQUESTS, "busy"),
        Error::NotFound => (StatusCode::NOT_FOUND, "scope_unavailable"),
        Error::CursorExpired => (StatusCode::GONE, "cursor_expired"),
        Error::Unavailable | Error::ReadFailed => (StatusCode::SERVICE_UNAVAILABLE, "unavailable"),
        Error::Deadline => (StatusCode::SERVICE_UNAVAILABLE, "deadline_exceeded"),
        Error::ResponseBudget => (StatusCode::PAYLOAD_TOO_LARGE, "response_budget_exhausted"),
    };
    let mut response = (
        status,
        Json(serde_json::json!({"code":code,"error":error.reason()})),
    )
        .into_response();
    if error == Error::Busy {
        response.headers_mut().insert(
            header::RETRY_AFTER,
            axum::http::HeaderValue::from_static("2"),
        );
    }
    response
}
