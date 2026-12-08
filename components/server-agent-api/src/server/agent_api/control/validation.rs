//! Typed validation for the existing command and product route adapters.
use super::*;

pub(super) fn command_value(
    name: &str,
    input: &Value,
    operation: &str,
) -> Result<Value, ActionError> {
    if name == "sessions.review_open" {
        only_keys(input, &["session_id", "path", "line"]).map_err(ActionError::validation)?;
        let session = arg_str(input, "session_id").map_err(ActionError::validation)?;
        let path = input["path"]
            .as_str()
            .ok_or_else(|| ActionError::argument("path must be a string"))?;
        let mut args = json!({"path": path, "reveal": true});
        if let Some(line) = input.get("line") {
            let line = line
                .as_u64()
                .filter(|line| (1..=u64::from(u32::MAX)).contains(line))
                .ok_or_else(|| {
                    ActionError::argument(format!("line must be an integer 1..={}", u32::MAX))
                })?;
            args["line"] = json!(line);
        }
        return command_value(
            "sync.apply",
            &json!({
                "state": format!("mobile-review:{session}"),
                "name": "open",
                "args": args
            }),
            operation,
        );
    }
    let (kind, fields) = command(name).ok_or("unknown_operation")?;
    let fields: Vec<_> = fields.split_whitespace().collect();
    only_keys(input, &fields).map_err(ActionError::validation)?;
    let mut fields_value = input.as_object().ok_or("invalid_argument")?.clone();
    if matches!(name, "queue.edit" | "drafts.edit") && !fields_value.contains_key("content") {
        return Err(ActionError::argument(
            "content is required for queue.edit and drafts.edit",
        ));
    }
    if name == "queue.submit" {
        let delivery = fields_value
            .remove("delivery")
            .map(serde_json::from_value::<crate::send_delivery::SendDelivery>)
            .transpose()
            .map_err(ActionError::from)?;
        let delivery = crate::send_delivery::SendDelivery::resolve(
            delivery,
            input["force"].as_bool().unwrap_or(false),
            input["front"].as_bool().unwrap_or(false),
        )?;
        if matches!(
            delivery,
            crate::send_delivery::SendDelivery::CurrentTurn
                | crate::send_delivery::SendDelivery::NextCheckpoint
                | crate::send_delivery::SendDelivery::WrapUp
        ) {
            return Err(ActionError::argument(
                "this command route takes queued delivery; consult queue.options for supported delivery modes",
            ));
        }
        fields_value.insert(
            "force".into(),
            json!(delivery == crate::send_delivery::SendDelivery::Interrupt),
        );
    }
    fields_value.insert("type".into(), json!(kind));
    if name == "sync.apply" {
        fields_value.insert("id".into(), json!(operation));
    } else {
        fields_value.insert("cmid".into(), json!(operation));
    }
    let value = Value::Object(fields_value);
    serde_json::from_value::<crate::core::Inbound>(value.clone()).map_err(ActionError::from)?;
    Ok(value)
}

pub(super) fn uri(pattern: &str, input: &Value) -> Result<String, ActionError> {
    let object = input
        .as_object()
        .ok_or_else(|| ActionError::argument("input must be an object"))?;
    let mut path = pattern.to_owned();
    for (key, value) in object {
        if key == "query" || key == "body" {
            continue;
        }
        let placeholder = format!("{{{key}}}");
        if !pattern.contains(&placeholder) {
            return Err(ActionError::argument(format!(
                "{} is not accepted; inspect the operation input fields",
                errors::rejected_field(key)
            )));
        }
        let id = value
            .as_str()
            .filter(|v| {
                !v.is_empty()
                    && v.len() <= 512
                    && !matches!(*v, "." | "..")
                    && v.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"-_:.@".contains(&b))
            })
            .ok_or_else(|| {
                ActionError::argument(format!("{key} must be a route ID string of 1..=512 bytes"))
            })?;
        path = path.replace(&placeholder, id);
    }
    if path.contains(['{', '}']) {
        return Err(ActionError::argument(
            "a required route ID field is missing; see matrix.control.describe",
        ));
    }
    if let Some(query) = object.get("query") {
        let query = query
            .as_object()
            .ok_or_else(|| ActionError::argument("query must be an object"))?;
        let mut encoded = url::form_urlencoded::Serializer::new(String::new());
        for (key, value) in query {
            let value = match value {
                Value::String(s) => s.clone(),
                Value::Number(_) | Value::Bool(_) => value.to_string(),
                _ => {
                    return Err(ActionError::argument(
                        "query values must be strings, numbers or booleans",
                    ));
                }
            };
            encoded.append_pair(key, &value);
        }
        path.push('?');
        path.push_str(&encoded.finish());
    }
    Ok(path)
}
