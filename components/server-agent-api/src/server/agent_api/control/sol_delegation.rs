//! Legacy input validation and durable refusal for the retired toggle.
use super::*;

pub(super) fn validate_input(input: &Value) -> Result<(), ActionError> {
    only_keys(input, &["session_id", "body"]).map_err(ActionError::validation)?;
    let id = arg_str(input, "session_id").map_err(ActionError::validation)?;
    if !crate::managed_calls::valid_id(id) {
        return Err("invalid_argument".into());
    }
    serde_json::from_value::<web::sol_delegation::Update>(input["body"].clone())
        .map_err(ActionError::from)?;
    Ok(())
}

/// Only a newly admitted operation gets here; the common operation ledger
/// still replays the exact committed result for an older matching operation.
pub(super) fn retired() -> Value {
    json!({"status":"rejected","error":"operation_retired","reason":"The Sol delegation preference is retired"})
}
