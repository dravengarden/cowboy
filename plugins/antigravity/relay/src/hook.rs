//! Fail-closed `PreToolUse` gate matching `antigravity-acp/hook.mjs` & `managed.mjs`.

use std::io::{self, Write};
use std::os::fd::RawFd;
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use url::Url;

#[path = "direct_native.rs"]
mod direct_native;
#[path = "mcp_call.rs"]
mod mcp_call;

const MAX_INPUT: usize = 1024 * 1024;
const READ_TIMEOUT: Duration = Duration::from_millis(5000);
const MAX_URL_LEN: usize = 8192;

const HOOK_PROFILE_ENV: &str = "COWBOY_HOOK_PROFILE";
const HOOK_PROFILE_ORDINARY: &str = "ordinary";
const URL_FETCH_CONFINED_ENV: &str = "COWBOY_URL_FETCH_CONFINED";

const MANAGED_ALLOWED: &[&str] = &[
    "mcp_matrix_ReadFile",
    "mcp_matrix_ListDirectory",
    "mcp_matrix_SearchFiles",
    "mcp_matrix_RunCommand",
    "mcp_matrix_UpdatePlan",
];

const ALWAYS_ALLOWED: &[&str] = &[
    "mcp_matrix_ReadFile",
    "mcp_matrix_ListDirectory",
    "mcp_matrix_SearchFiles",
    "mcp_matrix_WriteFile",
    "mcp_matrix_EditFile",
    "mcp_matrix_RunCommand",
    "mcp_matrix_StopCommand",
    "mcp_matrix_UpdatePlan",
    "ask_question",
    "search_web",
];

const URL_FETCH_TOOLS: &[&str] = &["read_url_content", "view_content_chunk"];

const DELEGATION_TOOLS: &[&str] = &[
    "invoke_subagent",
    "define_subagent",
    "manage_subagents",
    "send_message",
    "swarm",
    "post_message",
    "read_board",
    "swarm_wait",
    "claim_next",
    "run_workflow",
];

const SCHEDULE_TOOLS: &[&str] = &["schedule", "manage_task"];

const BROWSER_TOOLS: &[&str] = &[
    "execute_url",
    "browser_subagent",
    "open_browser_url",
    "capture_browser_screenshot",
];

pub const MANAGED_DENIAL_REASON: &str = "This is a read-only Matrix managed call. Only mcp_matrix_ReadFile, mcp_matrix_ListDirectory, mcp_matrix_SearchFiles, mcp_matrix_RunCommand (read-only, without network) and mcp_matrix_UpdatePlan are available; answer from what they show.";

pub const DENIAL_REASON: &str = "Matrix runs this session's workspace on another machine, so built-in file, command, subagent, schedule and workflow tools are disabled. Use only the tools of the `matrix` MCP server (ReadFile, ListDirectory, SearchFiles, WriteFile, EditFile, RunCommand, StopCommand, and the session's Matrix, memory and folder tools); search_web remains available for web search.";

const DELEGATION_REASON: &str = concat!(
    "Antigravity subagents, swarms and workflows are disabled in Matrix: they run in the ",
    "background after your turn, where the workspace tools are closed and the owner cannot ",
    "see them. To delegate a self-contained task, use mcp_matrix_Subagent: it works in the ",
    "same workspace and returns its report. In-turn subagents stop when your turn ends. ",
    "If Subagent advertises isolated Target Git worktrees, background:true with workspace:'share' ",
    "or 'branch' starts a durable child. Use mcp_matrix_StopSubagent to stop a child turn. ",
    "A subagent cannot start another subagent. To delegate ",
    "read-only work (review, analysis) to another session, use Matrix managed calls ",
    "(mcp_matrix_matrix_execute, or its listed cowboy_execute alias, with action calls.start or review.start); to delegate work ",
    "that edits files, queue it into another Matrix session (control.apply queue.submit). ",
    "Either way pass notify:true and end your turn; Matrix starts your next turn when it ",
    "finishes. Otherwise do the work yourself with the matrix tools.",
);

const SCHEDULE_REASON: &str = concat!(
    "Timers and background tasks are disabled in Matrix: they end when this Antigravity ",
    "process stops, which Matrix does when the session idles. Use RunCommand with ",
    "wait_seconds for a long command, or background:true when RunCommand advertises it. ",
    "Use notify:true on a Matrix call or session prompt to be ",
    "woken when it finishes, and a scheduled Matrix message for later work.",
);

const BROWSER_REASON: &str = "No browser or desktop is available in a Matrix session. Use search_web, mcp_matrix_RunCommand (e.g. curl) on the target machine, or a browser tool of the matrix MCP server when one is listed.";

pub const URL_DENIAL_REASON: &str =
    "read_url_content reads only public http:// and https:// URLs in a Matrix session.";

pub const DIRECT_URL_DENIAL_REASON: &str = "read_url_content and view_content_chunk are disabled because this session has no network-level private-IP confinement. Use search_web for web search, or fetch URLs explicitly on the target machine with mcp_matrix_RunCommand.";

fn is_cowboy_tool(name: &str) -> bool {
    let Some(suffix) = name
        .strip_prefix("mcp_matrix_")
        .or_else(|| name.strip_prefix("mcp_cowboy_"))
    else {
        return false;
    };
    !suffix.is_empty()
        && suffix.len() <= 64
        && suffix
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

fn contains_ascii_url(key: &str) -> bool {
    let bytes = key.as_bytes();
    bytes.windows(3).any(|w| w.eq_ignore_ascii_case(b"url"))
}

pub fn web_url_arguments(args: Option<&Value>) -> bool {
    let Some(map) = args.and_then(Value::as_object) else {
        return false;
    };
    let mut found = false;
    for (key, value) in map {
        if !contains_ascii_url(key) {
            continue;
        }
        found = true;
        let Some(raw) = value.as_str() else {
            return false;
        };
        if raw.encode_utf16().count() > MAX_URL_LEN {
            return false;
        }
        let Ok(parsed) = Url::parse(raw) else {
            return false;
        };
        if !matches!(parsed.scheme(), "http" | "https") {
            return false;
        }
    }
    found
}

fn specific_reason(name: &str) -> &'static str {
    if DELEGATION_TOOLS.contains(&name) {
        DELEGATION_REASON
    } else if SCHEDULE_TOOLS.contains(&name) {
        SCHEDULE_REASON
    } else if BROWSER_TOOLS.contains(&name) {
        BROWSER_REASON
    } else {
        DENIAL_REASON
    }
}

pub fn decide(input: Option<&str>, managed: bool, url_fetch_confined: bool) -> Value {
    decide_with_profile(input, managed, url_fetch_confined, false, false)
}

fn decide_with_profile(
    input: Option<&str>,
    managed: bool,
    url_fetch_confined: bool,
    is_direct_native: bool,
    executor: bool,
) -> Value {
    let parsed = input
        .filter(|text| text.len() <= MAX_INPUT)
        .and_then(|text| serde_json::from_str::<Value>(text).ok());
    let tool_call = parsed.as_ref().and_then(|v| v.get("toolCall"));
    let name = tool_call
        .and_then(|tc| tc.get("name"))
        .and_then(Value::as_str);
    let args = tool_call.and_then(|tc| tc.get("args"));
    // A lazy `call_mcp_tool` is judged as the tool it invokes (mcp_call.rs).
    let resolved;
    let (name, args) = if name == Some(mcp_call::CALL_MCP_TOOL) {
        resolved = mcp_call::resolve(args);
        match &resolved {
            Some((tool, inner)) => (Some(tool.as_str()), Some(inner)),
            None => (None, None),
        }
    } else {
        (name, args)
    };

    if executor && (!managed || is_direct_native) && name == Some("ask_question") {
        return json!({ "decision": "deny", "reason": "Stop and report STATUS: needs_context with the question for your planner." });
    }
    if is_direct_native {
        return direct_native::decide(name, args);
    }

    if managed {
        return match name {
            Some(tool)
                if MANAGED_ALLOWED.contains(&tool)
                    || tool.strip_prefix("mcp_cowboy_").is_some_and(|suffix| {
                        MANAGED_ALLOWED
                            .iter()
                            .any(|allowed| allowed.strip_prefix("mcp_matrix_") == Some(suffix))
                    }) =>
            {
                json!({ "decision": "allow" })
            }
            _ => json!({ "decision": "deny", "reason": MANAGED_DENIAL_REASON }),
        };
    }

    let Some(tool) = name else {
        return json!({ "decision": "deny", "reason": DENIAL_REASON });
    };

    if URL_FETCH_TOOLS.contains(&tool) {
        if !url_fetch_confined {
            return json!({ "decision": "deny", "reason": DIRECT_URL_DENIAL_REASON });
        }
        if tool == "read_url_content" && !web_url_arguments(args) {
            return json!({ "decision": "deny", "reason": URL_DENIAL_REASON });
        }
        return json!({ "decision": "allow" });
    }

    if ALWAYS_ALLOWED.contains(&tool) || is_cowboy_tool(tool) {
        return json!({ "decision": "allow" });
    }

    json!({ "decision": "deny", "reason": specific_reason(tool) })
}

fn read_fd_bounded(fd: RawFd, max_bytes: usize, timeout: Duration) -> Option<String> {
    let deadline = Instant::now() + timeout;
    let mut out = Vec::new();
    let mut buf = [0u8; 8192];
    loop {
        let remaining = deadline.checked_duration_since(Instant::now())?;
        let wait_ms = remaining.as_millis().min(i32::MAX as u128) as i32;
        let mut pfd = libc::pollfd {
            fd,
            events: libc::POLLIN,
            revents: 0,
        };
        let ready = unsafe { libc::poll(&mut pfd, 1, wait_ms) };
        if ready < 0 {
            let err = io::Error::last_os_error();
            if err.kind() == io::ErrorKind::Interrupted {
                continue;
            }
            return None;
        }
        if ready == 0 {
            return None;
        }
        if (pfd.revents & libc::POLLNVAL) != 0 {
            return None;
        }
        let n = unsafe { libc::read(fd, buf.as_mut_ptr().cast(), buf.len()) };
        if n < 0 {
            let err = io::Error::last_os_error();
            if err.kind() == io::ErrorKind::Interrupted {
                continue;
            }
            return None;
        }
        if n == 0 {
            break;
        }
        let count = n as usize;
        if out.len().saturating_add(count) > max_bytes {
            return None;
        }
        out.extend_from_slice(&buf[..count]);
    }
    String::from_utf8(out).ok()
}

pub fn run() -> i32 {
    let profile = std::env::var(HOOK_PROFILE_ENV).ok();
    let managed = profile.as_deref() != Some(HOOK_PROFILE_ORDINARY);
    let url_fetch_confined = std::env::var(URL_FETCH_CONFINED_ENV).ok().as_deref() == Some("1");
    let input = read_fd_bounded(libc::STDIN_FILENO, MAX_INPUT, READ_TIMEOUT);
    let executor = std::env::var("COWBOY_HOOK_EXECUTOR").ok().as_deref() == Some("executor-v1");
    let direct = profile.as_deref() == Some("direct-native");
    let decision = if executor || direct {
        decide_with_profile(
            input.as_deref(),
            managed,
            url_fetch_confined,
            direct,
            executor,
        )
    } else {
        decide(input.as_deref(), managed, url_fetch_confined)
    };
    let mut stdout = io::stdout().lock();
    let _ = writeln!(stdout, "{decision}");
    let _ = stdout.flush();
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(name: &str, args: Value) -> String {
        json!({ "toolCall": { "name": name, "args": args } }).to_string()
    }

    #[test]
    fn executor_question_refused_with_planner_directive() {
        let input = call("ask_question", json!({}));
        for direct in [false, true] {
            let result = decide_with_profile(Some(&input), false, false, direct, true);
            assert_eq!(result["decision"], "deny");
            assert!(
                result["reason"]
                    .as_str()
                    .unwrap()
                    .contains("STATUS: needs_context")
            );
        }
        assert_eq!(decide(Some(&input), false, false)["decision"], "allow");
        assert_eq!(
            decide(Some(&input), true, false)["reason"],
            MANAGED_DENIAL_REASON
        );
    }

    #[test]
    fn lazy_mcp_calls_are_judged_as_the_tool_they_name() {
        let lazy = |server: &str, tool: &str| {
            call(
                "call_mcp_tool",
                json!({ "Arguments": {}, "ServerName": server, "ToolName": tool }),
            )
        };
        for (managed, confined) in [(false, false), (true, false), (false, true)] {
            for (server, tool) in [
                ("matrix", "ReadFile"),
                ("matrix", "WriteFile"),
                ("matrix", "matrix_status"),
                ("cowboy", "cowboy_read"),
                ("unknown", "anything"),
                ("evil", "read_file"),
            ] {
                assert_eq!(
                    decide(Some(&lazy(server, tool)), managed, confined),
                    decide(
                        Some(&call(&format!("mcp_{server}_{tool}"), json!({}))),
                        managed,
                        confined
                    ),
                    "{server}/{tool} managed={managed}"
                );
            }
            for bad in [
                json!({}),
                json!({ "ToolName": "ReadFile" }),
                json!({ "ServerName": "matrix", "ToolName": "ReadFile", "Arguments": [] }),
            ] {
                assert_eq!(
                    decide(Some(&call("call_mcp_tool", bad)), managed, confined)["decision"],
                    "deny"
                );
            }
        }
        assert_eq!(
            decide(Some(&lazy("matrix", "ReadFile")), false, false)["decision"],
            "allow"
        );
        assert_eq!(
            decide(Some(&lazy("evil", "read_file")), false, false)["decision"],
            "deny"
        );
        assert_eq!(
            decide(Some(&call("read_file", json!({}))), false, false)["decision"],
            "deny"
        );
    }

    #[test]
    fn ordinary_policy_matches_hook_mjs() {
        for tool in ALWAYS_ALLOWED {
            assert_eq!(
                decide(Some(&call(tool, json!({}))), false, false)["decision"],
                "allow"
            );
        }
        assert_eq!(
            decide(
                Some(&call("mcp_matrix_custom-1_2", json!({}))),
                false,
                false
            )["decision"],
            "allow"
        );
        for bad in [
            "read_file",
            "mcp_matrix_",
            "mcp_matrix_a b",
            "mcp_matrix_x.y",
            "mcp_other_ReadFile",
        ] {
            assert_eq!(
                decide(Some(&call(bad, json!({}))), false, false)["decision"],
                "deny"
            );
        }
        assert_eq!(
            decide(Some(&call("invoke_subagent", json!({}))), false, false)["reason"],
            DELEGATION_REASON
        );
        assert_eq!(
            decide(Some(&call("schedule", json!({}))), false, false)["reason"],
            SCHEDULE_REASON
        );
        assert_eq!(
            decide(Some(&call("execute_url", json!({}))), false, false)["reason"],
            BROWSER_REASON
        );
    }

    #[test]
    fn url_fetch_requires_confinement_and_http_scheme() {
        let req = call(
            "read_url_content",
            json!({ "Url": "https://example.com/a" }),
        );
        let denied = decide(Some(&req), false, false);
        assert_eq!(denied["decision"], "deny");
        assert_eq!(denied["reason"], DIRECT_URL_DENIAL_REASON);

        assert_eq!(decide(Some(&req), false, true)["decision"], "allow");

        let file_req = call("read_url_content", json!({ "Url": "file:///etc/passwd" }));
        let bad = decide(Some(&file_req), false, true);
        assert_eq!(bad["decision"], "deny");
        assert_eq!(bad["reason"], URL_DENIAL_REASON);

        assert_eq!(
            decide(Some(&call("view_content_chunk", json!({}))), false, false)["reason"],
            DIRECT_URL_DENIAL_REASON
        );
        assert_eq!(
            decide(Some(&call("view_content_chunk", json!({}))), false, true)["decision"],
            "allow"
        );
    }

    #[test]
    fn managed_policy_fails_closed() {
        for tool in MANAGED_ALLOWED {
            assert_eq!(
                decide(Some(&call(tool, json!({}))), true, true)["decision"],
                "allow"
            );
        }
        for denied in [
            "mcp_matrix_WriteFile",
            "mcp_matrix_EditFile",
            "search_web",
            "ask_question",
        ] {
            let reply = decide(Some(&call(denied, json!({}))), true, true);
            assert_eq!(reply["decision"], "deny");
            assert_eq!(reply["reason"], MANAGED_DENIAL_REASON);
        }
    }

    #[test]
    fn malformed_or_missing_input_fails_closed() {
        assert_eq!(decide(None, false, false)["decision"], "deny");
        assert_eq!(decide(Some("{"), false, false)["decision"], "deny");
        assert_eq!(decide(Some("{}"), false, false)["decision"], "deny");
    }
}
