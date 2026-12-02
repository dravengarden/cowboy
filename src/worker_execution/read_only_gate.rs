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

fn is_readiness_probe(argv: &[&str], _workspace_cwd: &str) -> bool {
    argv.len() == 5
        && argv[0] == "/bin/sh"
        && argv[1] == "-c"
        && argv[2] == READINESS_SCRIPT
        && argv[3] == "sh"
        && argv[4].starts_with('/')
        && !argv[4].contains('\0')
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

/// Strict depth-1 child allowlist for extension tool calls (`channelKind == "subagent"`
/// on Tier A OR any worker launched with `subagent_policy.is_some()` on Tier B).
#[must_use]
pub(super) fn is_child_allowed_extension_tool(
    server: &str,
    original_tool: &str,
    is_memory: bool,
) -> bool {
    if is_memory || server == "matrix" {
        return matches!(
            original_tool,
            "memory_search" | "memory_get" | "memory_read"
        );
    }
    if server == "cowboy" {
        return matches!(
            original_tool,
            "cowboy_status" | "cowboy_read" | "cowboy_receipt"
        );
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
            json!({"argv": ["/bin/sh", "-c", READINESS_SCRIPT, "sh", "relative/path"]}),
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
        assert!(is_child_allowed_extension_tool(
            "matrix",
            "memory_search",
            true
        ));
        assert!(is_child_allowed_extension_tool(
            "matrix",
            "memory_get",
            true
        ));
        assert!(is_child_allowed_extension_tool(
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
}
