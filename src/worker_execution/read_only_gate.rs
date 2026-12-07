//! Trusted Rust worker read-only & depth-1 extension gates for durable Tier B
//! subagents and Tier A subagent channels (`docs/antigravity-m3-complete-subagents.md` §4.1, §5.2).

use serde_json::Value;

use super::ledger::READINESS_SCRIPT;

/// Validate an incoming unit mutation-socket JSON-RPC request when the worker
/// is launched with a read-only `SubagentLaunchPolicy` (`enable_write_tools == false`).
pub(super) fn check_read_only_unit_request(
    method: &str,
    params: &Value,
    workspace_cwd: &str,
) -> Result<(), &'static str> {
    if method.starts_with("cowboy/") {
        return Ok(());
    }
    match method {
        "fs/readFile" | "fs/readDirectory" | "fs/listDirectory" | "fs/getMetadata" | "fs/stat"
        | "fs/realpath" | "fs/canonicalize" | "fs/open" | "fs/readBlock" | "fs/close" => Ok(()),
        "process/read" | "process/terminate" | "process/kill" | "process/signal"
        | "process/wait" => Ok(()),
        "process/start" => check_read_only_process_start(params, workspace_cwd),
        "process/write" => Err("subagent read-only policy refuses process/write"),
        other if other.starts_with("fs/") => {
            Err("subagent read-only policy refuses filesystem mutations")
        }
        _ => Err("subagent read-only policy refuses this execution method"),
    }
}

fn check_read_only_process_start(params: &Value, workspace_cwd: &str) -> Result<(), &'static str> {
    if params.get("pipeStdin").and_then(Value::as_bool) == Some(true) {
        return Err("subagent read-only policy refuses pipeStdin");
    }
    // Never allow custom environment variables (`LD_PRELOAD`, `RIPGREP_CONFIG_PATH`,
    // `GIT_CONFIG_*`, etc.) to turn allowed read-only commands into code execution.
    if let Some(env) = params.get("env")
        && !env.is_null()
        && !env.as_object().is_some_and(serde_json::Map::is_empty)
    {
        return Err("subagent read-only policy refuses custom process env");
    }
    if let Some(policy) = params.get("envPolicy")
        && !policy.is_null()
    {
        let Some(obj) = policy.as_object() else {
            return Err("subagent read-only policy requires object envPolicy");
        };
        if let Some(set_map) = obj.get("set")
            && !set_map.is_null()
            && !set_map.as_object().is_some_and(serde_json::Map::is_empty)
        {
            return Err("subagent read-only policy refuses envPolicy.set overrides");
        }
    }
    check_read_only_cwd(params.get("cwd"), workspace_cwd)?;
    let Some(raw_argv) = params.get("argv").and_then(Value::as_array) else {
        return Err("subagent read-only policy requires argv array");
    };
    let mut argv = Vec::with_capacity(raw_argv.len());
    for item in raw_argv {
        let Some(s) = item.as_str() else {
            return Err("subagent read-only policy requires string argv elements");
        };
        argv.push(s);
    }
    if is_readiness_probe(&argv, workspace_cwd) || is_safe_search_rg(&argv) {
        return Ok(());
    }
    Err("subagent read-only policy permits only SearchFiles rg and startup readiness probe")
}

fn check_read_only_cwd(raw_cwd: Option<&Value>, workspace_cwd: &str) -> Result<(), &'static str> {
    let Some(val) = raw_cwd.filter(|v| !v.is_null()) else {
        return Ok(());
    };
    let Some(s) = val.as_str() else {
        return Err("subagent read-only policy requires string cwd");
    };
    let path_str = if let Some(rest) = s.strip_prefix("file://") {
        rest
    } else if s.starts_with('/') {
        s
    } else {
        return Err("subagent read-only policy requires absolute or file:// cwd");
    };
    if !path_str.starts_with('/')
        || path_str.contains('\0')
        || path_str.split('/').any(|seg| seg == "..")
    {
        return Err("subagent read-only policy refuses invalid cwd");
    }
    let normalized_ws = workspace_cwd.trim_end_matches('/');
    let normalized_cwd = path_str.trim_end_matches('/');
    if !normalized_ws.is_empty()
        && normalized_cwd != normalized_ws
        && !normalized_cwd.starts_with(&format!("{normalized_ws}/"))
    {
        return Err("subagent read-only policy refuses cwd outside bound workspace");
    }
    Ok(())
}

fn is_readiness_probe(argv: &[&str], workspace_cwd: &str) -> bool {
    argv.len() == 5
        && argv[0] == "/bin/sh"
        && argv[1] == "-c"
        && argv[2] == READINESS_SCRIPT
        && argv[3] == "sh"
        && argv[4].trim_end_matches('/') == workspace_cwd.trim_end_matches('/')
}

/// Matches the exact fixed-shape `rg` invocations constructed by
/// `antigravity-acp/facade.mjs` `SearchFiles`, rejecting `--pre`, `--pre-glob`,
/// `-z`/`--search-zip`, or any unrecognized flag.
fn is_safe_search_rg(argv: &[&str]) -> bool {
    if argv.len() < 3 || argv[0] != "rg" {
        return false;
    }
    // Mode 1: file-name search (`rg --files --color=never [--glob-case-insensitive] [--glob <g>] [-- <path>]`)
    if argv[1] == "--files" && argv[2] == "--color=never" {
        let mut idx = 3;
        if argv.get(idx) == Some(&"--glob-case-insensitive") {
            idx += 1;
        }
        if argv.get(idx) == Some(&"--glob") {
            if argv.get(idx + 1).is_none() {
                return false;
            }
            idx += 2;
        }
        if idx == argv.len() {
            return true;
        }
        return idx + 2 == argv.len() && argv[idx] == "--";
    }
    // Mode 2: content search (`rg --line-number --no-heading --with-filename --color=never --max-columns=1000 --max-columns-preview [--ignore-case] [--glob <g>] -e <pat> -- <path>`)
    const CONTENT_PREFIX: &[&str] = &[
        "rg",
        "--line-number",
        "--no-heading",
        "--with-filename",
        "--color=never",
        "--max-columns=1000",
        "--max-columns-preview",
    ];
    if argv.len() < CONTENT_PREFIX.len() + 4 || !argv.starts_with(CONTENT_PREFIX) {
        return false;
    }
    let mut idx = CONTENT_PREFIX.len();
    if argv.get(idx) == Some(&"--ignore-case") {
        idx += 1;
    }
    if argv.get(idx) == Some(&"--glob") {
        if argv.get(idx + 1).is_none() {
            return false;
        }
        idx += 2;
    }
    idx + 4 == argv.len() && argv[idx] == "-e" && argv[idx + 2] == "--"
}

pub(super) fn is_control_server(server: &str) -> bool {
    matches!(server, "matrix" | "cowboy")
}

fn is_control_read(tool: &str) -> bool {
    matches!(
        tool,
        "matrix_status"
            | "matrix_read"
            | "matrix_receipt"
            | "cowboy_status"
            | "cowboy_read"
            | "cowboy_receipt"
    )
}

fn is_control_execute(tool: &str) -> bool {
    matches!(tool, "matrix_execute" | "cowboy_execute")
}

fn is_memory_tool(server: &str, tool: &str, is_memory: bool) -> bool {
    is_memory || server == "zion" || (server == "matrix" && tool.starts_with("memory_"))
}

/// Strict depth-1 child allowlist for extension tool calls (`channelKind == "subagent"`
/// on Tier A OR any worker launched with `subagent_policy.is_some()` on Tier B).
#[must_use]
pub(super) fn is_child_allowed_extension_tool(
    server: &str,
    original_tool: &str,
    is_memory: bool,
) -> bool {
    if is_memory_tool(server, original_tool, is_memory) {
        return matches!(original_tool, "memory_search" | "memory_get");
    }
    if is_control_server(server) {
        return is_control_read(original_tool);
    }
    true
}

/// Strict allowlist for `tools/list` on a Stage 3 Swarm worker.
/// Swarm workers always receive `cowboy` MCP (`cowboy_status`, `cowboy_read`,
/// `cowboy_receipt`, and depth-scoped `cowboy_execute` for `swarm.*` only),
/// while Matrix read-only tools and user MCP servers require `enable_mcp_tools`.
#[must_use]
pub(super) fn is_swarm_worker_allowed_list_tool(
    server: &str,
    original_tool: &str,
    is_memory: bool,
    is_user_server: bool,
    allow_mcp: bool,
) -> bool {
    if is_memory_tool(server, original_tool, is_memory) {
        return allow_mcp && matches!(original_tool, "memory_search" | "memory_get");
    }
    if is_user_server {
        return allow_mcp;
    }
    if is_control_server(server) {
        return is_control_read(original_tool) || is_control_execute(original_tool);
    }
    allow_mcp
}

/// Strict depth-scoped allowlist for `tools/call` on a Stage 3 Swarm worker.
/// Rejects every non-`swarm.*` `cowboy_execute` action (`calls.*`, `subagents.*`,
/// `commands.*`, `control.apply`, etc.) and every coordinator-only Swarm action
/// (`swarm.title`, `swarm.plan`, `swarm.close`, `swarm.stop`, `swarm.resume`),
/// and restricts depth-2 helpers from spawning or killing workers.
#[must_use]
pub(super) fn is_swarm_worker_allowed_call(
    server: &str,
    original_tool: &str,
    is_memory: bool,
    is_user_server: bool,
    policy: &crate::runtime_wire::SwarmLaunchPolicy,
    arguments: &Value,
) -> bool {
    if !is_swarm_worker_allowed_list_tool(
        server,
        original_tool,
        is_memory,
        is_user_server,
        policy.enable_mcp_tools,
    ) {
        return false;
    }
    if is_control_server(server) && is_control_execute(original_tool) {
        let Some(action) = arguments.get("action").and_then(Value::as_str) else {
            return false;
        };
        return matches!(
            (policy.depth, action),
            (
                1,
                "swarm.read"
                    | "swarm.post"
                    | "swarm.claim"
                    | "swarm.complete_task"
                    | "swarm.add"
                    | "swarm.kill"
                    | "swarm.model",
            ) | (
                2,
                "swarm.read" | "swarm.post" | "swarm.claim" | "swarm.complete_task",
            )
        );
    }
    true
}

/// Strict allowlist for `tools/list` on a Stage 4 workflow child agent.
/// Workflow child agents always receive `cowboy` MCP (`cowboy_status`,
/// `cowboy_read`, `cowboy_receipt`, and `cowboy_execute` restricted to
/// `workflows.agent_finish` only), while Matrix read-only tools and user MCP
/// servers require `enable_mcp_tools`.
#[must_use]
pub(super) fn is_workflow_agent_allowed_list_tool(
    server: &str,
    original_tool: &str,
    is_memory: bool,
    is_user_server: bool,
    allow_mcp: bool,
) -> bool {
    if is_memory_tool(server, original_tool, is_memory) {
        return allow_mcp && matches!(original_tool, "memory_search" | "memory_get");
    }
    if is_user_server {
        return allow_mcp;
    }
    if is_control_server(server) {
        return is_control_read(original_tool) || is_control_execute(original_tool);
    }
    allow_mcp
}

/// Strict allowlist for `tools/call` on a Stage 4 workflow child agent.
/// Rejects every `cowboy_execute` action except `workflows.agent_finish`.
#[must_use]
pub(super) fn is_workflow_agent_allowed_call(
    server: &str,
    original_tool: &str,
    is_memory: bool,
    is_user_server: bool,
    policy: &crate::runtime_wire::WorkflowAgentLaunchPolicy,
    arguments: &Value,
) -> bool {
    if !is_workflow_agent_allowed_list_tool(
        server,
        original_tool,
        is_memory,
        is_user_server,
        policy.enable_mcp_tools,
    ) {
        return false;
    }
    if is_control_server(server) && is_control_execute(original_tool) {
        return arguments.get("action").and_then(Value::as_str) == Some("workflows.agent_finish");
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn read_only_gate_allows_search_files_rg_and_readiness_probe() {
        let cwd = "/srv/worktrees/child-1";
        let files_rg = json!({
            "argv": ["rg", "--files", "--color=never", "--glob-case-insensitive", "--glob", "*.rs", "--", "src"]
        });
        assert!(check_read_only_unit_request("process/start", &files_rg, cwd).is_ok());

        let files_root = json!({"argv": ["rg", "--files", "--color=never"]});
        assert!(check_read_only_unit_request("process/start", &files_root, cwd).is_ok());

        let content_rg = json!({
            "argv": [
                "rg", "--line-number", "--no-heading", "--with-filename", "--color=never",
                "--max-columns=1000", "--max-columns-preview", "--ignore-case",
                "--glob", "*.rs", "-e", "fn main", "--", "."
            ]
        });
        assert!(check_read_only_unit_request("process/start", &content_rg, cwd).is_ok());

        let probe = json!({
            "argv": ["/bin/sh", "-c", READINESS_SCRIPT, "sh", cwd]
        });
        assert!(check_read_only_unit_request("process/start", &probe, cwd).is_ok());

        assert!(check_read_only_unit_request("fs/readFile", &json!({}), cwd).is_ok());
        assert!(check_read_only_unit_request("fs/listDirectory", &json!({}), cwd).is_ok());
        assert!(check_read_only_unit_request("fs/getMetadata", &json!({}), cwd).is_ok());
    }

    #[test]
    fn read_only_gate_refuses_writes_arbitrary_shells_and_rg_exec_flags() {
        let cwd = "/srv/worktrees/child-1";
        assert!(check_read_only_unit_request("fs/writeFile", &json!({}), cwd).is_err());
        assert!(check_read_only_unit_request("fs/editFile", &json!({}), cwd).is_err());
        assert!(check_read_only_unit_request("process/write", &json!({}), cwd).is_err());

        for bad in [
            json!({"argv": ["bash", "-c", "rm -rf /"]}),
            json!({"argv": ["rg", "--files", "--color=never", "--pre", "sh"]}),
            json!({"argv": ["rg", "--files", "--color=never", "--pre-glob", "*.sh"]}),
            json!({"argv": ["rg", "--files", "--color=never", "-z"]}),
            json!({"argv": ["rg", "--files", "--color=never", "--search-zip"]}),
            json!({"argv": ["rg", "--files", "--color=never"], "pipeStdin": true}),
            json!({"argv": ["rg", "--files", "--color=never"], "env": {"RIPGREP_CONFIG_PATH": "/repo/.rgrc"}}),
            json!({"argv": ["rg", "--files", "--color=never"], "env": {"LD_PRELOAD": "/repo/evil.so"}}),
            json!({"argv": ["rg", "--files", "--color=never"], "envPolicy": {"set": {"LD_PRELOAD": "/repo/evil.so"}}}),
            json!({"argv": ["rg", "--files", "--color=never"], "cwd": "file:///srv/worktrees/child-1/../escape"}),
            json!({"argv": ["rg", "--files", "--color=never"], "cwd": "file:///etc"}),
            json!({"argv": ["/bin/sh", "-c", READINESS_SCRIPT, "sh", "relative/path"]}),
            json!({"argv": ["/bin/sh", "-c", READINESS_SCRIPT, "sh", "/other/unrelated"]}),
        ] {
            assert!(
                check_read_only_unit_request("process/start", &bad, cwd).is_err(),
                "expected refusal for {bad}"
            );
        }
    }

    #[test]
    fn child_extension_allowlist_blocks_cowboy_execute_and_memory_mutations() {
        assert!(is_child_allowed_extension_tool(
            "cowboy",
            "cowboy_status",
            false
        ));
        assert!(is_child_allowed_extension_tool(
            "cowboy",
            "cowboy_read",
            false
        ));
        assert!(is_child_allowed_extension_tool(
            "cowboy",
            "cowboy_receipt",
            false
        ));
        assert!(!is_child_allowed_extension_tool(
            "cowboy",
            "cowboy_execute",
            false
        ));
        for server in ["zion", "matrix"] {
            assert!(is_child_allowed_extension_tool(
                server,
                "memory_search",
                false
            ));
            assert!(!is_child_allowed_extension_tool(
                server,
                "memory_put",
                false
            ));
        }
        assert!(is_child_allowed_extension_tool(
            "matrix",
            "memory_get",
            true
        ));
        assert!(!is_child_allowed_extension_tool(
            "matrix",
            "memory_read",
            true
        ));
        assert!(!is_child_allowed_extension_tool(
            "matrix",
            "memory_put",
            true
        ));
        assert!(!is_child_allowed_extension_tool(
            "matrix",
            "memory_forget",
            true
        ));
        assert!(!is_child_allowed_extension_tool(
            "matrix",
            "memory_execute",
            true
        ));
        assert!(is_child_allowed_extension_tool(
            "custom_mcp",
            "query_docs",
            false
        ));
    }

    #[test]
    fn both_control_plane_spellings_have_identical_child_and_memory_policy() {
        for server in ["matrix", "cowboy"] {
            for prefix in ["matrix", "cowboy"] {
                for suffix in ["status", "read", "receipt"] {
                    let tool = format!("{prefix}_{suffix}");
                    assert!(is_child_allowed_extension_tool(server, &tool, false));
                    assert!(is_swarm_worker_allowed_list_tool(
                        server, &tool, false, false, false
                    ));
                    assert!(is_workflow_agent_allowed_list_tool(
                        server, &tool, false, false, false
                    ));
                    assert!(!is_child_allowed_extension_tool(server, &tool, true));
                }
                let execute = format!("{prefix}_execute");
                assert!(!is_child_allowed_extension_tool(server, &execute, false));
                assert!(!is_child_allowed_extension_tool(server, "unknown", false));
            }
        }
        for server in ["matrix", "zion"] {
            assert!(is_child_allowed_extension_tool(
                server,
                "memory_search",
                true
            ));
            assert!(!is_child_allowed_extension_tool(server, "memory_put", true));
            assert!(!is_child_allowed_extension_tool(
                server,
                "matrix_execute",
                true
            ));
        }
    }

    #[test]
    fn swarm_worker_extension_allowlist_enforces_depth_and_mcp_gate() {
        let depth1_no_mcp = crate::runtime_wire::SwarmLaunchPolicy {
            swarm_id: "swarm-1".to_owned(),
            coordinator_session_id: "coord-1".to_owned(),
            member_id: "mem-1".to_owned(),
            member_name: "worker-1".to_owned(),
            depth: 1,
            enable_write_tools: false,
            enable_mcp_tools: false,
        };
        assert!(depth1_no_mcp.validate().is_ok());

        // Depth 1 allowed Swarm actions.
        for action in [
            "swarm.post",
            "swarm.claim",
            "swarm.complete_task",
            "swarm.add",
            "swarm.kill",
            "swarm.model",
        ] {
            assert!(
                is_swarm_worker_allowed_call(
                    "cowboy",
                    "cowboy_execute",
                    false,
                    false,
                    &depth1_no_mcp,
                    &json!({"action": action}),
                ),
                "depth 1 should allow {action}"
            );
        }

        // Coordinator-only & non-swarm actions blocked even at depth 1.
        for action in [
            "swarm.title",
            "swarm.plan",
            "swarm.close",
            "swarm.stop",
            "swarm.resume",
            "calls.start",
            "subagents.start",
            "commands.start",
            "control.apply",
        ] {
            assert!(
                !is_swarm_worker_allowed_call(
                    "cowboy",
                    "cowboy_execute",
                    false,
                    false,
                    &depth1_no_mcp,
                    &json!({"action": action}),
                ),
                "depth 1 must block {action}"
            );
        }

        // Depth 2 blocks swarm.add and swarm.kill, still allows post/claim/complete_task/model.
        let mut depth2_with_mcp = depth1_no_mcp.clone();
        depth2_with_mcp.depth = 2;
        depth2_with_mcp.enable_mcp_tools = true;
        assert!(depth2_with_mcp.validate().is_ok());
        assert!(is_swarm_worker_allowed_call(
            "cowboy",
            "cowboy_execute",
            false,
            false,
            &depth2_with_mcp,
            &json!({"action": "swarm.post"}),
        ));
        assert!(!is_swarm_worker_allowed_call(
            "cowboy",
            "cowboy_execute",
            false,
            false,
            &depth2_with_mcp,
            &json!({"action": "swarm.add"}),
        ));
        assert!(!is_swarm_worker_allowed_call(
            "cowboy",
            "cowboy_execute",
            false,
            false,
            &depth2_with_mcp,
            &json!({"action": "swarm.kill"}),
        ));
        for server in ["matrix", "cowboy"] {
            for tool in ["matrix_execute", "cowboy_execute"] {
                assert!(is_swarm_worker_allowed_call(
                    server,
                    tool,
                    false,
                    false,
                    &depth2_with_mcp,
                    &json!({"action":"swarm.post"}),
                ));
                assert!(!is_swarm_worker_allowed_call(
                    server,
                    tool,
                    false,
                    false,
                    &depth2_with_mcp,
                    &json!({"action":"swarm.kill"}),
                ));
            }
        }

        // MCP gating: enable_mcp_tools=false blocks Matrix & user servers; true allows read-only Matrix & user servers.
        assert!(!is_swarm_worker_allowed_call(
            "matrix",
            "memory_search",
            true,
            false,
            &depth1_no_mcp,
            &json!({}),
        ));
        assert!(!is_swarm_worker_allowed_call(
            "custom_mcp",
            "query",
            false,
            true,
            &depth1_no_mcp,
            &json!({}),
        ));
        assert!(is_swarm_worker_allowed_call(
            "matrix",
            "memory_search",
            true,
            false,
            &depth2_with_mcp,
            &json!({}),
        ));
        assert!(!is_swarm_worker_allowed_call(
            "matrix",
            "memory_put",
            true,
            false,
            &depth2_with_mcp,
            &json!({}),
        ));
        assert!(is_swarm_worker_allowed_call(
            "custom_mcp",
            "query",
            false,
            true,
            &depth2_with_mcp,
            &json!({}),
        ));
    }

    #[test]
    fn swarm_launch_policy_validation_rejects_reserved_names_and_bad_depth() {
        for bad_name in [
            "",
            "all",
            "coordinator",
            "coordinator-1",
            "Upper",
            "-bad",
            "a".repeat(25).as_str(),
        ] {
            let p = crate::runtime_wire::SwarmLaunchPolicy {
                swarm_id: "s1".to_owned(),
                coordinator_session_id: "c1".to_owned(),
                member_id: "m1".to_owned(),
                member_name: bad_name.to_owned(),
                depth: 1,
                enable_write_tools: true,
                enable_mcp_tools: false,
            };
            assert!(p.validate().is_err(), "expected invalid name: {bad_name:?}");
        }
        for bad_depth in [0u8, 3, 255] {
            let p = crate::runtime_wire::SwarmLaunchPolicy {
                swarm_id: "s1".to_owned(),
                coordinator_session_id: "c1".to_owned(),
                member_id: "m1".to_owned(),
                member_name: "worker-1".to_owned(),
                depth: bad_depth,
                enable_write_tools: true,
                enable_mcp_tools: false,
            };
            assert!(p.validate().is_err(), "expected invalid depth: {bad_depth}");
        }
    }
}
