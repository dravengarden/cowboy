//! Direct-native PreToolUse policy, mirrored by antigravity-acp/direct-native-policy.mjs.

use std::fs;
use std::path::Path;

use serde_json::{Value, json};

use super::{
    BROWSER_TOOLS, DELEGATION_TOOLS, DIRECT_URL_DENIAL_REASON, URL_DENIAL_REASON, URL_FETCH_TOOLS,
    is_cowboy_tool, web_url_arguments,
};

pub(super) fn decide(name: Option<&str>, args: Option<&Value>, url_fetch_confined: bool) -> Value {
    let path = std::env::var_os("COWBOY_DIRECT_NATIVE_MODE_FILE");
    let writable = path.as_deref().map(Path::new).is_some_and(read_writable);
    decision(name, args, url_fetch_confined, writable)
}

fn read_writable(path: &Path) -> bool {
    fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
        .is_some_and(|state| {
            state["schema"].as_u64() == Some(1)
                && state["mode"].as_str() == Some("writable")
                && state["generation"]
                    .as_u64()
                    .is_some_and(|generation| generation <= 9_007_199_254_740_991)
        })
}

fn decision(
    name: Option<&str>,
    args: Option<&Value>,
    url_fetch_confined: bool,
    writable: bool,
) -> Value {
    let deny = |reason| json!({ "decision": "deny", "reason": reason });
    let Some(name) = name else {
        return deny("unknown_tool_denied");
    };
    match name {
        "write_file" | "edit_file" | "run_command" => {
            if writable {
                json!({ "decision": "force_ask" })
            } else {
                deny("plan_mode_refused")
            }
        }
        // The checked-in preflight does not establish the complete read-action schema.
        "manage_task" if writable => deny("manage_task_mutation_denied"),
        "manage_task" => deny("plan_mode_refused"),
        "schedule" => deny("builtin_orchestration_disabled"),
        name if DELEGATION_TOOLS.contains(&name) || BROWSER_TOOLS.contains(&name) => {
            deny("builtin_orchestration_disabled")
        }
        name if URL_FETCH_TOOLS.contains(&name) => {
            if !url_fetch_confined {
                return deny(DIRECT_URL_DENIAL_REASON);
            }
            if name == "read_url_content" && !web_url_arguments(args) {
                return deny(URL_DENIAL_REASON);
            }
            json!({ "decision": "allow" })
        }
        "read_file" | "update_steps" | "ask_question" | "search_web" => {
            json!({ "decision": "allow" })
        }
        name if is_cowboy_tool(name) => json!({ "decision": "allow" }),
        _ => deny("unknown_tool_denied"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn direct_native_allowlist_fails_closed() {
        for name in ["write_file", "edit_file", "run_command"] {
            assert_eq!(
                decision(Some(name), None, false, true),
                json!({ "decision": "force_ask" }),
            );
            assert_eq!(
                decision(Some(name), None, false, false)["reason"],
                "plan_mode_refused",
            );
        }
        for name in DELEGATION_TOOLS.iter().chain(BROWSER_TOOLS) {
            assert_eq!(
                decision(Some(name), None, false, true)["reason"],
                "builtin_orchestration_disabled",
            );
        }
        assert_eq!(
            decision(Some("manage_task"), None, false, true)["reason"],
            "manage_task_mutation_denied",
        );
        assert_eq!(
            decision(Some("read_url_content"), None, true, false)["reason"],
            URL_DENIAL_REASON,
        );
        assert_eq!(
            decision(Some("read_file"), None, false, false)["decision"],
            "allow",
        );
        assert_eq!(
            decision(None, None, true, true)["reason"],
            "unknown_tool_denied",
        );
        assert!(!read_writable(Path::new("")));
    }
}
