//! Agent API adapter for a session-owned delegation preference.
use super::*;

pub(super) fn parse_update(
    input: &Value,
) -> Result<(&str, web::sol_delegation::Update), &'static str> {
    only_keys(input, &["session_id", "body"]).map_err(|_| "invalid_argument")?;
    let id = arg_str(input, "session_id").map_err(|_| "invalid_argument")?;
    if !crate::managed_calls::valid_id(id) {
        return Err("invalid_argument");
    }
    let update = serde_json::from_value(input["body"].clone()).map_err(|_| "invalid_argument")?;
    Ok((id, update))
}

/// Called only from the admitted control dispatch; return a definite refusal
/// (rather than an HTTP error or an uncertain result) for ownership, widening,
/// and revision conflicts. The existing operation ledger persists the result.
pub(super) async fn write(
    state: &AppState,
    parent: &SessionMeta,
    input: &Value,
    auth: &web::AuthenticatedProductRequest,
) -> Result<Value, String> {
    use web::sol_delegation::{SetError, set_for_caller, view};
    let (id, update) = parse_update(input)?;
    match set_for_caller(state, id, update, auth).await {
        Ok(setting) => {
            let meta = state
                .hub
                .session_info(id)
                .map_or_else(|| parent.clone(), |info| info.meta);
            Ok(json!({"status":"committed","result":view(state, &meta, setting)}))
        }
        Err(error) => {
            let status = if error == SetError::OutcomeUnknown {
                "unknown"
            } else {
                "rejected"
            };
            let mut receipt = json!({"status":status,"error":error.code(),"reason":error.reason()});
            if let SetError::Conflict(current) = error {
                receipt["current"] = json!(current);
            }
            Ok(receipt)
        }
    }
}
