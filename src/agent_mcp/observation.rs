//! SEP-414 trace context validation at the stdio boundary. Trace carrier
//! data is not an authority signal or a source of telemetry dimensions.

use blitz_observability::{Method, TraceContext};
use serde_json::Value;

pub(super) fn trace(params: &Value) -> Result<Option<TraceContext>, (i64, String)> {
    params
        .get("_meta")
        .map(TraceContext::extract)
        .transpose()
        .map(Option::flatten)
        .map_err(|_| (-32602, "invalid trace context; omit the optional trace metadata or supply a valid traceparent".into()))
}

fn method_label(method: &str) -> &'static str {
    match method {
        "tools/call" => Method::ToolsCall,
        "tools/list" => Method::ToolsList,
        "resources/read" => Method::ResourcesRead,
        "resources/list" => Method::ResourcesList,
        "server/discover" => Method::Discover,
        "skills/list" => Method::SkillsList,
        "skills/get" => Method::SkillsGet,
        "initialize" => return "initialize",
        "prompts/list" => return "prompts/list",
        "prompts/get" => return "prompts/get",
        "resources/templates/list" => return "resources/templates/list",
        "ping" => return "ping",
        _ => Method::Other,
    }
    .as_str()
}

fn tool_label(method: &str, params: &Value) -> &'static str {
    if method != "tools/call" {
        return "none";
    }
    match params["name"].as_str() {
        Some("cowboy_status") => "cowboy_status",
        Some("cowboy_read") => "cowboy_read",
        Some("cowboy_execute") => "cowboy_execute",
        Some("cowboy_receipt") => "cowboy_receipt",
        _ => "other",
    }
}

pub(super) fn record(
    method: &str,
    params: &Value,
    trace_valid: bool,
    result: &Result<Value, (i64, String)>,
) {
    let trace_state = if !trace_valid {
        "invalid"
    } else if params["_meta"].get("traceparent").is_some() {
        "present"
    } else {
        "absent"
    };
    let outcome = match result {
        Ok(value) if value["isError"] == true => "tool_error",
        Ok(_) => "ok",
        Err((-32602, _)) => "invalid_argument",
        Err((-32002, _)) => "not_found",
        Err((-32601, _)) => "unsupported",
        Err(_) => "error",
    };
    // Do not record trace IDs, baggage, URIs, arbitrary tool names or errors.
    // Legacy calls need no default logging; for an explicit SEP-414 carrier
    // record the finite observation on the shim's stderr diagnostics lane.
    let (method, tool) = (method_label(method), tool_label(method, params));
    if trace_state == "absent" {
        tracing::debug!(
            mcp_method = method,
            mcp_tool = tool,
            trace_context = trace_state,
            outcome,
            "Cowboy MCP request"
        );
    } else {
        tracing::info!(
            mcp_method = method,
            mcp_tool = tool,
            trace_context = trace_state,
            outcome,
            "Cowboy MCP request"
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn validates_trace_carriers_and_bounds_labels() {
        assert!(trace(&json!({})).unwrap().is_none());
        assert!(trace(&json!({"_meta":{"traceparent":"00-11111111111111111111111111111111-2222222222222222-01"}})).unwrap().is_some());
        assert!(trace(&json!({"_meta":{"traceparent":"00-00000000000000000000000000000000-2222222222222222-01"}})).is_err());
        assert!(trace(&json!({"_meta":{"baggage":"x=y"}})).is_err());
        assert_eq!(method_label("unrecognized"), "other");
        assert_eq!(
            tool_label("tools/call", &json!({"name":"unrecognized"})),
            "other"
        );
    }
}
