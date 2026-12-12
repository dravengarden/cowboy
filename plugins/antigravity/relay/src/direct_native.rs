//! Direct-native PreToolUse policy, mirrored by antigravity-acp/direct-native-policy.mjs.

use std::fs;
use std::path::Path;

use serde_json::{Value, json};
use url::Url;

use super::{BROWSER_TOOLS, URL_DENIAL_REASON, contains_ascii_url, web_url_arguments};

const READ_ONLY_MCP: &[&str] = &[
    "mcp_matrix_matrix_status",
    "mcp_matrix_matrix_read",
    "mcp_matrix_matrix_receipt",
    "mcp_matrix_cowboy_status",
    "mcp_matrix_cowboy_read",
    "mcp_matrix_cowboy_receipt",
    "mcp_cowboy_matrix_status",
    "mcp_cowboy_matrix_read",
    "mcp_cowboy_matrix_receipt",
    "mcp_cowboy_cowboy_status",
    "mcp_cowboy_cowboy_read",
    "mcp_cowboy_cowboy_receipt",
    "mcp_zion_memory_search",
    "mcp_zion_memory_get",
];

pub(super) fn decide(name: Option<&str>, args: Option<&Value>) -> Value {
    let path = std::env::var_os("COWBOY_DIRECT_NATIVE_MODE_FILE");
    let writable = path.as_deref().map(Path::new).is_some_and(read_writable);
    let servers = std::env::var("COWBOY_DIRECT_NATIVE_MCP_SERVERS").unwrap_or_default();
    decision(name, args, writable, &servers)
}

fn read_writable(path: &Path) -> bool {
    fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
        .is_some_and(|state| {
            state["schema"].as_f64() == Some(1.0)
                && state["mode"].as_str() == Some("writable")
                && state["generation"].as_f64().is_some_and(|generation| {
                    (0.0..=9_007_199_254_740_991.0).contains(&generation)
                        && generation.fract() == 0.0
                })
        })
}

fn valid_server(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'-'))
}

fn admitted_mcp_tool(name: &str, servers: &str) -> bool {
    ["cowboy", "zion", "matrix"]
        .into_iter()
        .chain(servers.split(',').filter(|name| valid_server(name)))
        .any(|server| {
            name.strip_prefix("mcp_")
                .and_then(|suffix| suffix.strip_prefix(server))
                .and_then(|suffix| suffix.strip_prefix('_'))
                .is_some_and(|tool| {
                    !tool.is_empty()
                        && tool.len() <= 64
                        && tool
                            .bytes()
                            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
                })
        })
}

fn read_action(args: Option<&Value>, keys: &[&str], allowed: &[&str]) -> bool {
    let Some(args) = args.and_then(Value::as_object) else {
        return false;
    };
    let supplied = keys.iter().filter_map(|key| args.get(*key));
    let mut found = false;
    for value in supplied {
        found = true;
        if !value.as_str().is_some_and(|value| allowed.contains(&value)) {
            return false;
        }
    }
    found
}

// Same-user development host, not a DNS/redirect or kernel network boundary.
fn public_host(hostname: &str) -> bool {
    let host = hostname.strip_suffix('.').unwrap_or(hostname);
    if host.starts_with('[') {
        let first = host.split(':').next().unwrap_or_default();
        return first.len() == 5
            && (first.starts_with("[2") || first.starts_with("[3"))
            && first[1..].bytes().all(|c| c.is_ascii_hexdigit())
            && !host.starts_with("[2001:db8:");
    }
    if let Ok(ip) = host.parse::<std::net::Ipv4Addr>() {
        let [a, b, c, _] = ip.octets();
        return !(matches!(a, 0 | 10 | 127 | 224..=255)
            || (a == 100 && (64..=127).contains(&b))
            || (a == 169 && b == 254)
            || (a == 172 && (16..=31).contains(&b))
            || (a == 192 && (b == 168 || (b == 0 && matches!(c, 0 | 2))))
            || (a == 198 && (matches!(b, 18 | 19) || (b == 51 && c == 100)))
            || (a == 203 && b == 0 && c == 113));
    }
    host.contains('.')
        && !["localhost", "local", "internal", "home.arpa"]
            .iter()
            .any(|suffix| host == *suffix || host.ends_with(&format!(".{suffix}")))
}

fn public_url_arguments(args: Option<&Value>) -> bool {
    web_url_arguments(args)
        && args.and_then(Value::as_object).is_some_and(|map| {
            map.iter()
                .filter(|(key, _)| contains_ascii_url(key))
                .all(|(_, value)| {
                    value
                        .as_str()
                        .and_then(|raw| Url::parse(raw).ok())
                        .is_some_and(|url| url.host_str().is_some_and(public_host))
                })
        })
}

// Gemini function-declaration name grammar: what `agy` can name a tool at all.
fn valid_tool_name(name: &str) -> bool {
    let bytes = name.as_bytes();
    (1..=128).contains(&bytes.len())
        && (bytes[0].is_ascii_alphabetic() || bytes[0] == b'_')
        && bytes
            .iter()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'.' | b':' | b'-'))
}

fn deny(reason: &str) -> Value {
    json!({ "decision": "deny", "reason": reason })
}

fn allow() -> Value {
    json!({ "decision": "allow" })
}

/// Writable mode is an explicit deny-list: headless browser orchestration,
/// invalid `read_url_content` URLs and malformed tool names stay refused while
/// every other tool `agy` (or a plugin) offers runs. Plan mode keeps the closed
/// read-only allowlist.
fn decision(name: Option<&str>, args: Option<&Value>, writable: bool, servers: &str) -> Value {
    let Some(name) = name else {
        return deny("unknown_tool_denied");
    };
    if BROWSER_TOOLS.contains(&name) {
        return deny("builtin_orchestration_disabled");
    }
    if name == "read_url_content" {
        let valid = if writable {
            web_url_arguments(args)
        } else {
            public_url_arguments(args)
        };
        return if valid {
            allow()
        } else {
            deny(URL_DENIAL_REASON)
        };
    }
    if writable {
        return if valid_tool_name(name) || admitted_mcp_tool(name, servers) {
            allow()
        } else {
            deny("unknown_tool_denied")
        };
    }
    plan_decision(name, args, servers)
}

fn plan_decision(name: &str, args: Option<&Value>, servers: &str) -> Value {
    let read_only = |admitted| {
        if admitted {
            allow()
        } else {
            deny("plan_mode_refused")
        }
    };
    match name {
        "write_file" | "edit_file" | "run_command" | "generate_image" | "define_subagent"
        | "send_message" | "run_workflow" | "schedule" | "post_message" | "swarm_wait"
        | "claim_next" => read_only(false),
        "manage_task" => read_only(read_action(
            args,
            &["Action", "action"],
            &["list", "status"],
        )),
        "manage_subagents" => read_only(read_action(args, &["Action", "action"], &["list"])),
        "swarm" => read_only(read_action(
            args,
            &["Action", "action"],
            &["status", "models"],
        )),
        "invoke_subagent" => {
            read_only(read_action(args, &["TypeName", "type_name"], &["research"]))
        }
        "read_file" | "grep_search" | "find_by_name" | "list_dir" | "view_file_outline"
        | "view_code_item" | "update_steps" | "ask_question" | "search_web" | "list_resources"
        | "read_resource" | "view_content_chunk" | "read_board" => allow(),
        name if admitted_mcp_tool(name, servers) => {
            if READ_ONLY_MCP.contains(&name) {
                allow()
            } else {
                json!({ "decision": "force_ask" })
            }
        }
        _ => deny("unknown_tool_denied"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn direct_native_policy_matches_shared_fixture() {
        let fixture: Value =
            serde_json::from_str(include_str!("../testdata/direct-native-policy.json")).unwrap();
        for case in fixture["cases"].as_array().unwrap() {
            for (writable, field) in [(true, "writable"), (false, "plan")] {
                for (name, args) in attempts(case) {
                    // The hook entry point resolves `call_mcp_tool` first.
                    let resolved = (name == Some(super::super::mcp_call::CALL_MCP_TOOL))
                        .then(|| super::super::mcp_call::resolve(args));
                    let (name, args) = match &resolved {
                        Some(Some((tool, inner))) => (Some(tool.as_str()), Some(inner)),
                        Some(None) => (None, None),
                        None => (name, args),
                    };
                    let result =
                        decision(name, args, writable, fixture["servers"].as_str().unwrap());
                    assert_eq!(result, case[field], "{name:?} {args:?} {field}");
                }
            }
        }
        assert!(!read_writable(Path::new("")));
    }

    fn attempts(case: &Value) -> Vec<(Option<&str>, Option<&Value>)> {
        case["names"]
            .as_array()
            .unwrap()
            .iter()
            .map(|name| (name.as_str(), case.get("args")))
            .collect()
    }
}
