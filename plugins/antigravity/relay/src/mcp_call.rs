//! Lazy MCP calls, mirrored by antigravity-acp/mcp-call.mjs.
//!
//! agy 1.5.26+ loads client MCP tools lazily: the model reaches them through
//! the built-in `call_mcp_tool` with `{ServerName, ToolName, Arguments}`
//! instead of by their own `mcp_<server>_<tool>` name. The gate resolves such
//! a call to the name it would have had and judges it by exactly the same
//! rules. A call that cannot be resolved unambiguously has no name, which every
//! policy denies.

use serde_json::{Map, Value};

pub(super) const CALL_MCP_TOOL: &str = "call_mcp_tool";

fn valid(name: &str, extra: &[u8]) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-' || extra.contains(&c))
}

/// The single value present under any of `keys`: `Ok(None)` when absent,
/// `Err(())` when two spellings disagree.
fn field<'a>(args: &'a Map<String, Value>, keys: &[&str]) -> Result<Option<&'a Value>, ()> {
    let mut values = keys.iter().filter_map(|key| args.get(*key));
    let Some(first) = values.next() else {
        return Ok(None);
    };
    if values.all(|value| value == first) {
        Ok(Some(first))
    } else {
        Err(())
    }
}

/// `mcp_<ServerName>_<ToolName>` and the inner arguments (an object, or an
/// object encoded as JSON; absent means none), or `None` when unresolvable.
pub(super) fn resolve(args: Option<&Value>) -> Option<(String, Value)> {
    let args = args?.as_object()?;
    let server = field(args, &["ServerName", "serverName", "server_name"]).ok()??;
    let tool = field(args, &["ToolName", "toolName", "tool_name"]).ok()??;
    let (server, tool) = (server.as_str()?, tool.as_str()?);
    if !valid(server, b".") || !valid(tool, b"") {
        return None;
    }
    let inner = match field(args, &["Arguments", "arguments"]).ok()? {
        None => Value::Object(Map::new()),
        Some(Value::String(text)) => serde_json::from_str::<Value>(text).ok()?,
        Some(value) => value.clone(),
    };
    if !inner.is_object() {
        return None;
    }
    Some((format!("mcp_{server}_{tool}"), inner))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn resolves_only_unambiguous_calls() {
        let observed =
            json!({ "Arguments": {}, "ServerName": "matrix", "ToolName": "matrix_status" });
        assert_eq!(
            resolve(Some(&observed)),
            Some(("mcp_matrix_matrix_status".to_owned(), json!({})))
        );
        assert_eq!(
            resolve(Some(
                &json!({ "server_name": "zion", "tool_name": "memory_get", "arguments": "{\"id\":\"m\"}" })
            )),
            Some(("mcp_zion_memory_get".to_owned(), json!({ "id": "m" })))
        );
        for bad in [
            json!({}),
            json!({ "ToolName": "ReadFile" }),
            json!({ "ServerName": "matrix" }),
            json!({ "ServerName": "matrix", "ToolName": "bad name" }),
            json!({ "ServerName": "../matrix", "ToolName": "ReadFile" }),
            json!({ "ServerName": "matrix", "ToolName": "ReadFile", "toolName": "RunCommand" }),
            json!({ "ServerName": "matrix", "ToolName": "ReadFile", "Arguments": [] }),
            json!({ "ServerName": "matrix", "ToolName": "ReadFile", "Arguments": "{" }),
            json!({ "ServerName": "matrix", "ToolName": "ReadFile", "Arguments": 3 }),
            json!("x"),
        ] {
            assert_eq!(resolve(Some(&bad)), None, "{bad}");
        }
        assert_eq!(resolve(None), None);
    }
}
