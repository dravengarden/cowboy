//! `cowboy mcp`: a stdio MCP server for the agent of a Cowboy session.
//!
//! It forwards each tool call as one gateway action and holds no connection
//! between calls, so an idle server costs nothing. Outside a Cowboy session,
//! it advertises no tools. A bound parent retains its small discovery surface
//! while its gateway starts; every operation still requires a live grant.

use serde_json::{Value, json};
use tokio::io::{
    AsyncBufReadExt as _, AsyncRead, AsyncReadExt as _, AsyncWrite, AsyncWriteExt as _, BufReader,
};
use tokio::sync::Mutex;

use crate::managed_calls::cli::{exchange, wiring};
use crate::managed_calls::protocol::{Action, MAX_WAIT_MS};

// The resident tool surface. The on-demand SDK catalog behind it is served
// by the Controller (`cowboy_server::agent_api`), so catalog edits do not
// recompile this crate.
pub const EXECUTE_DESCRIPTION: &str = "Perform one scoped Cowboy action; discover arguments with cowboy_read(help). action + arguments, and a stable operation ID for writes. Reuse identical input/ID after uncertainty; query cowboy_receipt. Actions have individual receipts, never a cross-action transaction. Calls obey the session's Tools policy.";

pub const RECEIPT_DESCRIPTION: &str = "Resolve an uncertain action without running code. Supply its original operation and domain from live help. unknown does not prove failure; never retry under a new ID blindly.";

pub const STATUS_DESCRIPTION: &str = "This Cowboy session in one call: status, queue/draft counts, placement, and whether managed agent calls are enabled. No arguments.";

pub const READ_DESCRIPTION: &str = "Read Cowboy state and preferences. Pass help:'index' for on-demand APIs, or code: the body of async ({cowboy}) => { CODE }. Await calls, return selected JSON. TS/JS; no network/files; 16 calls, result16KiB, timeout_ms<=60000. Full SDK: cowboy://sdk/v1. Errors have .code.";

/// Short server instructions, sent once at MCP initialization (`v1_current`).
pub const INSTRUCTIONS: &str = "Prefer Cowboy MCP for Cowboy state/control; CLI is a fallback. Compose reads in one cowboy_read; discover domain help only when needed and reuse its revision. cowboy_status needs no program.";

/// Compact server instructions for `v2_compact` launch-descriptor profile.
pub const V2_COMPACT_INSTRUCTIONS: &str = "Prefer Cowboy MCP for Cowboy state/control; CLI is a fallback. Batch help in one call (help:'calls,review' or exact help:'review.start'); pass {chars:12000,compact:true} to calls.result to avoid pagination; cowboy_status needs no program.";

pub const V2_COMPACT_READ_DESCRIPTION: &str = "Read Cowboy state and preferences. Pass help:'index', comma-batched help:'calls,review', or exact help:'review.start'; or code: async ({cowboy}) => { CODE }. TS/JS; <=16 calls, <=16KiB, timeout_ms<=60000. Full SDK: cowboy://sdk/v1.";

#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct LaunchProfile {
    profile: Option<String>,
    catalog_digest: Option<String>,
    min_shim_version: Option<String>,
}

impl LaunchProfile {
    fn is_v2_compact(&self) -> bool {
        self.profile.as_deref() == Some("v2_compact")
    }

    fn validate_shim_version(&self) -> bool {
        let Some(min_ver) = self.min_shim_version.as_deref() else {
            return true;
        };
        let Ok(required) = semver::Version::parse(min_ver) else {
            return false;
        };
        let Ok(current) = semver::Version::parse(env!("CARGO_PKG_VERSION")) else {
            return true;
        };
        current >= required
    }
}

/// Resolve the immutable Cowboy MCP launch profile directly from the
/// authenticated `COWBOY_CALL_CONTEXT` or `COWBOY_SESSION_EXTENSIONS`
/// descriptor prepared BEFORE `cowboy mcp` starts — never waiting on
/// `AgentStatus` so `tools/list` and `instructions` remain deterministic across
/// gateway startup delays or reconnects.
fn launch_profile_from_descriptors() -> LaunchProfile {
    if let Ok(w) = wiring()
        && w.cowboy_mcp_profile().is_some()
    {
        return LaunchProfile {
            profile: w.cowboy_mcp_profile().map(str::to_owned),
            catalog_digest: w.catalog_digest().map(str::to_owned),
            min_shim_version: w.min_shim_version().map(str::to_owned),
        };
    }
    if let Some(ext_path) = std::env::var_os("COWBOY_SESSION_EXTENSIONS")
        && ext_path != "disabled"
        && std::path::Path::new(&ext_path).is_absolute()
        && let Ok(bytes) = std::fs::read(&ext_path)
        && bytes.len() <= 65_536
        && let Ok(val) = serde_json::from_slice::<Value>(&bytes)
        && let Some(cm) = val.get("cowboy_mcp").and_then(Value::as_object)
    {
        return LaunchProfile {
            profile: cm.get("profile").and_then(Value::as_str).map(str::to_owned),
            catalog_digest: cm
                .get("catalog_digest")
                .and_then(Value::as_str)
                .map(str::to_owned),
            min_shim_version: cm
                .get("min_shim_version")
                .and_then(Value::as_str)
                .map(str::to_owned),
        };
    }
    LaunchProfile::default()
}

const PROTOCOL_VERSIONS: &[&str] = &["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const SDK_URI: &str = "cowboy://sdk/v1";
const MAX_MESSAGE_BYTES: usize = 1024 * 1024;
const MAX_IN_FLIGHT: usize = 16;

#[derive(clap::Args)]
pub struct McpArgs {
    /// Private Machine-prepared descriptor for an explicitly admitted MCP binding.
    #[arg(long, conflicts_with = "binding_capabilities")]
    pub binding: Option<std::path::PathBuf>,
    /// Report this exact CLI's native binding protocol without opening a gateway.
    #[arg(long)]
    pub binding_capabilities: bool,
}

mod binding;
mod skills;

fn tools(actions: bool, v2_compact: bool) -> Value {
    let read_desc = if v2_compact {
        V2_COMPACT_READ_DESCRIPTION
    } else {
        READ_DESCRIPTION
    };
    let mut tools = json!([
        {
            "name": "cowboy_status",
            "description": STATUS_DESCRIPTION,
            "inputSchema": {"type": "object", "properties": {}, "additionalProperties": false},
            "annotations": {"readOnlyHint": true, "openWorldHint": false},
        },
        {
            "name": "cowboy_read",
            "description": read_desc,
            "inputSchema": {
                "type": "object",
                "properties": {
                    "code": {"type": "string"},
                    "help": {"type":"string"},
                    "language": {"enum": ["ts", "js"]},
                    "format": {"enum": ["body", "module"]},
                    "timeout_ms": {"type": "integer", "minimum": 1, "maximum": 60000},
                },
                "additionalProperties": false,
            },
            "annotations": {"readOnlyHint": true, "openWorldHint": false},
        },
        {
            "name":"cowboy_execute","description":EXECUTE_DESCRIPTION,
            "inputSchema":{"type":"object","properties":{
                "action":{"type":"string"},"arguments":{"type":"object"},"operation":{"type":"string"}
            },"required":["action","arguments","operation"],"additionalProperties":false},
            "annotations":{"readOnlyHint":false,"destructiveHint":true,"idempotentHint":true,"openWorldHint":false}
        },
        {
            "name":"cowboy_receipt","description":RECEIPT_DESCRIPTION,
            "inputSchema":{"type":"object","properties":{
                "domain":{"type":"string"},"operation":{"type":"string"}
            },"required":["domain","operation"],"additionalProperties":false},
            "annotations":{"readOnlyHint":true,"openWorldHint":false}
        },
    ]);
    if !actions {
        tools.as_array_mut().unwrap().truncate(2);
    }
    tools
}

#[derive(Clone, Default)]
struct Surface {
    enabled: bool,
    actions: bool,
    commands: bool,
    orchestrator_accepted: bool,
    subagents_enabled: bool,
    subagents_worktrees: bool,
    swarm_enabled: bool,
    workflows_enabled: bool,
    launch_profile: LaunchProfile,
}

impl From<bool> for Surface {
    fn from(enabled: bool) -> Self {
        Self {
            enabled,
            actions: enabled,
            commands: false,
            orchestrator_accepted: false,
            subagents_enabled: false,
            subagents_worktrees: false,
            swarm_enabled: false,
            workflows_enabled: false,
            launch_profile: LaunchProfile::default(),
        }
    }
}

/// Discovery is not authorization. A new parent's gateway is reconciled only
/// after its worker is ready, which can depend on MCP initialization finishing.
/// Do not freeze a temporary absence into an empty tool set or wait for that
/// cycle here. Invalid local descriptors advertise nothing; a bound
/// parent keeps the stable surface through startup/reconnect and each call
/// re-reads its context and is authorized by the Controller.
fn available() -> Surface {
    let Some(path) = std::env::var_os(crate::execution_protocol::CALL_CONTEXT_ENV) else {
        return Surface::default();
    };
    if !std::path::Path::new(&path).is_absolute() {
        return Surface::default();
    }
    let launch_profile = launch_profile_from_descriptors();
    if !launch_profile.validate_shim_version() {
        return Surface::default();
    }
    if !matches!(wiring(), Ok(_) | Err("context_unavailable")) {
        return Surface::default();
    }
    let mut surface = Surface::from(true);
    surface.launch_profile = launch_profile;
    surface
}

#[cfg(test)]
fn startup_surface(reply: &Value) -> Surface {
    if reply["state"] == "ok" {
        Surface {
            enabled: true,
            actions: reply["actions"] == true,
            commands: reply["commands"]["enabled"] == true,
            orchestrator_accepted: reply["orchestrator_accepted"] == true,
            subagents_enabled: reply["subagents"]["enabled"] == true,
            subagents_worktrees: reply["subagents"]["worktrees"] == true,
            swarm_enabled: reply["swarm"]["enabled"] == true,
            workflows_enabled: reply["workflows"]["enabled"] == true,
            launch_profile: LaunchProfile::default(),
        }
    } else if matches!(
        reply["error"]["code"].as_str(),
        Some("gateway_unavailable" | "permission_denied")
    ) {
        // An installed context can precede its Controller acknowledgement, or
        // refer to a grant being replaced. Neither grants access to a call.
        Surface::from(true)
    } else {
        Surface::default()
    }
}

fn action(name: &str, arguments: &Value) -> Result<Action, String> {
    let arguments = match arguments {
        Value::Null => json!({}),
        // The tag selects the action; a tool argument never may.
        Value::Object(map) if !map.contains_key("kind") => arguments.clone(),
        _ => return Err("arguments must be a JSON object without `kind`".into()),
    };
    let mut tagged = arguments;
    if name == "cowboy_read" && tagged.get("help").is_some() {
        let topic = help_topic(&tagged).ok_or(HELP_USAGE)?;
        // Dotted operation names ("review.start") and comma-batched topics
        // ("calls,review") resolve in the Controller; the charset keeps literals safe.
        if !topic
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'.' || b == b',')
            || topic.len() > 96
        {
            return Err("invalid help topic; help:'index' lists the topics".into());
        }
        return Ok(Action::AgentRead {
            code: format!(
                "return await cowboy.api.help({});",
                serde_json::to_string(topic).unwrap()
            ),
            language: Some("js".into()),
            format: None,
            // The caller's deadline also bounds the Controller's slot wait.
            timeout_ms: match tagged.get("timeout_ms") {
                None | Some(Value::Null) => None,
                Some(value) => Some(
                    value
                        .as_u64()
                        .filter(|ms| (1..=MAX_WAIT_MS).contains(ms))
                        .ok_or(HELP_USAGE)?,
                ),
            },
        });
    }
    if name == "cowboy_receipt" {
        if tagged.as_object().is_none_or(|map| map.len() != 2)
            || tagged["domain"]
                .as_str()
                .is_none_or(|id| !crate::managed_calls::valid_id(id))
            || tagged["operation"]
                .as_str()
                .is_none_or(|id| !crate::managed_calls::valid_id(id))
        {
            return Err("receipt takes exactly `domain` and `operation` IDs".into());
        }
        return Ok(Action::AgentInvoke {
            action: "receipts.get".into(),
            arguments: tagged,
            operation: None,
            peer_wait_ms: None,
        });
    }
    tagged["kind"] = json!(match name {
        "cowboy_status" => "agent_status",
        "cowboy_read" => "agent_read",
        "cowboy_execute" => "agent_invoke",
        _ => return Err(format!("unknown tool {name}")),
    });
    let action: Action = serde_json::from_value(tagged).map_err(|error| {
        // Serde names the offending field or type, never another caller's data.
        format!("invalid arguments: {error}")
    })?;
    if let Err(error) = action.validate() {
        return Err(read_problem(&action)
            .map_or_else(|| format!("invalid arguments: {error}"), str::to_owned));
    }
    Ok(action)
}

/// Name the rule a rejected read broke; "invalid_contract" alone made agents
/// guess (a timeout_ms above the maximum was the usual cause).
fn read_problem(action: &Action) -> Option<&'static str> {
    let Action::AgentRead {
        code,
        language,
        format,
        timeout_ms,
    } = action
    else {
        return None;
    };
    Some(
        if timeout_ms.is_some_and(|ms| ms == 0 || ms > MAX_WAIT_MS) {
            "invalid arguments: timeout_ms must be an integer from 1 to 60000"
        } else if language
            .as_deref()
            .is_some_and(|l| !matches!(l, "ts" | "js"))
        {
            "invalid arguments: language must be ts or js"
        } else if format
            .as_deref()
            .is_some_and(|f| !matches!(f, "body" | "module"))
        {
            "invalid arguments: format must be body or module"
        } else if code.trim().is_empty() {
            "invalid arguments: code is empty"
        } else {
            "invalid arguments: code is too large or contains a NUL byte"
        },
    )
}

const HELP_USAGE: &str =
    "help takes one topic string and optional timeout_ms; send code in a separate call";

/// A help request's topic. `timeout_ms` is tolerated because agents attach it
/// to every read; `code`, `language` and `format` make the request ambiguous.
fn help_topic(arguments: &Value) -> Option<&str> {
    let map = arguments.as_object()?;
    if map.keys().any(|key| key != "help" && key != "timeout_ms") {
        return None;
    }
    map["help"].as_str().filter(|topic| !topic.is_empty())
}

/// One compact text block: the gateway envelope minus its wire schema.
fn tool_result(mut reply: Value) -> Value {
    let failed = reply.get("state").and_then(Value::as_str) != Some("ok");
    if let Some(object) = reply.as_object_mut() {
        object.remove("schema");
        if !failed {
            object.remove("state");
        }
    }
    let text = if !failed
        && reply
            .as_object()
            .is_some_and(|o| o.len() == 1 && o.contains_key("value"))
    {
        reply["value"].to_string()
    } else {
        reply.to_string()
    };
    json!({"content": [{"type": "text", "text": text}], "isError": failed})
}

async fn handle(
    method: &str,
    params: &Value,
    surface: impl Into<Surface>,
) -> Result<Value, (i64, String)> {
    let Surface {
        enabled,
        actions,
        commands,
        orchestrator_accepted,
        subagents_enabled,
        subagents_worktrees,
        swarm_enabled,
        workflows_enabled,
        launch_profile,
    } = surface.into();
    let v2_compact = launch_profile.is_v2_compact();
    match method {
        "initialize" => {
            let requested = params.get("protocolVersion").and_then(Value::as_str);
            let version = requested
                .filter(|version| PROTOCOL_VERSIONS.contains(version))
                .unwrap_or(PROTOCOL_VERSIONS[0]);
            let instructions = if !enabled {
                ""
            } else if v2_compact {
                V2_COMPACT_INSTRUCTIONS
            } else {
                INSTRUCTIONS
            };
            let mut experimental = json!({
                "cowboyCommands": {"enabled": commands},
                "cowboyOrchestrator": {"accepted": orchestrator_accepted},
                "cowboySubagents": {
                    "enabled": subagents_enabled,
                    "worktrees": subagents_worktrees
                },
                "cowboySwarm": {
                    "enabled": swarm_enabled
                },
                "cowboyWorkflows": {
                    "enabled": workflows_enabled
                }
            });
            if let Some(profile) = launch_profile.profile.as_deref() {
                experimental["cowboyMcpProfile"] = json!({
                    "profile": profile,
                    "catalog_digest": launch_profile.catalog_digest,
                });
            }
            let mut capabilities = json!({
                "tools": {}, "resources": {}, "experimental": experimental,
            });
            if enabled {
                capabilities["prompts"] = json!({});
                capabilities["extensions"] = json!({"io.modelcontextprotocol/skills": {}});
            }
            Ok(json!({
                "protocolVersion": version,
                "capabilities": capabilities,
                "serverInfo": {"name": "cowboy", "version": env!("CARGO_PKG_VERSION")},
                "instructions": instructions,
            }))
        }
        "skills/list" | "skills/get" | "prompts/list" | "prompts/get" => {
            skills::discover(method, params, enabled)
        }

        "ping" => Ok(json!({})),
        "tools/list" => {
            Ok(json!({"tools": if enabled { tools(actions, v2_compact) } else { json!([]) }}))
        }
        "resources/list" => Ok(json!({"resources": if enabled {
            json!([{"uri": SDK_URI, "name": "Cowboy agent SDK", "mimeType": "text/typescript"}])
        } else {
            json!([])
        }})),
        "resources/templates/list" => Ok(json!({"resourceTemplates":[]})),
        "resources/read" => {
            let uri = skills::uri(params)?;
            if enabled && uri == SDK_URI {
                let reply = discover(&json!({"help":"read"})).await;
                let types = reply
                    .pointer("/value/types")
                    .and_then(Value::as_str)
                    .ok_or((-32002, "Controller SDK unavailable".into()))?;
                Ok(
                    json!({"contents": [{"uri": SDK_URI, "mimeType": "text/typescript", "text": types}]}),
                )
            } else {
                skills::read(uri, enabled).await
            }
        }
        "tools/call" => {
            if !enabled {
                return Err((-32602, "Cowboy agent tools are unavailable here".into()));
            }
            let name = params
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or_default();
            if !matches!(
                name,
                "cowboy_status" | "cowboy_read" | "cowboy_execute" | "cowboy_receipt"
            ) {
                return Err((-32602, "unknown tool".into()));
            }
            if !actions && matches!(name, "cowboy_execute" | "cowboy_receipt") {
                return Ok(tool_result(
                    json!({"state":"error","error":{"code":"unsupported_capability"}}),
                ));
            }
            if name == "cowboy_read" && params["arguments"].get("help").is_some() {
                let mut reply = match help_topic(&params["arguments"]) {
                    Some(_) => discover(&params["arguments"]).await,
                    None => {
                        json!({"state":"error","error":{"code":"invalid_help","message":HELP_USAGE}})
                    }
                };
                if !actions && let Some(value) = reply.get_mut("value") {
                    value["available_actions"] = json!([]);
                    if value.get("actions").is_some() {
                        value["actions"] = json!([]);
                    }
                }
                return Ok(tool_result(reply));
            }
            let action = match action(name, params.get("arguments").unwrap_or(&Value::Null)) {
                Ok(action) => action,
                Err(message) => {
                    return Ok(tool_result(
                        json!({"state":"error","error":{"code":"invalid_argument","message":message}}),
                    ));
                }
            };
            let Ok(context) = wiring() else {
                return Ok(tool_result(
                    json!({"state":"error","error":{"code":"context_unavailable"}}),
                ));
            };
            let mut reply = exchange_agent_action(context, action).await;
            if name == "cowboy_status" && reply["state"] == "ok" {
                reply["client"] = json!({"action_catalog":true,"receipt_domains":"dynamic"});
            }
            Ok(tool_result(reply))
        }
        _ => Err((-32601, "method not found".into())),
    }
}

async fn exchange_agent_action(
    context: crate::managed_calls::cli::Wiring,
    mut action: Action,
) -> Value {
    let requested = match &action {
        Action::AgentInvoke {
            action, arguments, ..
        } => crate::managed_calls::protocol::peer_wait_requested(action, arguments),
        _ => None,
    };
    let Some(requested) = requested else {
        let timeout = action.wait_ms();
        return exchange(context, action, timeout).await;
    };
    exchange_peer_wait(context, &mut action, requested).await
}

async fn exchange_peer_wait(
    context: crate::managed_calls::cli::Wiring,
    action: &mut Action,
    requested: u64,
) -> Value {
    let mut legacy_wait = false;
    if let Action::AgentInvoke {
        arguments,
        peer_wait_ms,
        ..
    } = &mut *action
    {
        let status = exchange(context.clone(), Action::AgentStatus {}, 0).await;
        let limit = status["peer_wait_limit_ms"].as_u64();
        if status["state"] == "ok" && limit.is_none() {
            if let Some(input) = arguments["input"].as_object_mut() {
                input.remove("wait_ms_before_async");
            }
            legacy_wait = true;
        }
        let wait = requested
            .min(limit.unwrap_or_default())
            .min(crate::managed_calls::protocol::MAX_WAIT_MS);
        *peer_wait_ms = (wait > 0).then_some(wait);
    }
    // Status is read-only preflight with its own timeout. Start the
    // submission deadline only when the negotiated action is ready to send.
    let deadline = tokio::time::Instant::now()
        + std::time::Duration::from_millis(crate::managed_calls::reply_budget::client_ms(action));
    let opted_in = action.peer_reply_budget_ms().is_some();
    match tokio::time::timeout_at(
        deadline,
        exchange_peer_submission(context, action, opted_in, legacy_wait),
    )
    .await
    {
        Ok(reply) => reply,
        Err(_) => {
            json!({"schema":1,"state":"error","error":{"code":"outcome_unknown","admission":"unknown"}})
        }
    }
}

async fn exchange_peer_submission(
    context: crate::managed_calls::cli::Wiring,
    action: &Action,
    opted_in: bool,
    mut legacy_wait: bool,
) -> Value {
    let mut reply = exchange(context.clone(), action.clone(), action.wait_ms()).await;
    if opted_in
        && matches!(
            reply.pointer("/error/code").and_then(Value::as_str),
            Some("unsupported_capability" | "invalid_contract")
        )
        && reply.pointer("/error/admission").and_then(Value::as_str) == Some("not_submitted")
        && let Action::AgentInvoke {
            mut arguments,
            action,
            operation,
            ..
        } = action.clone()
    {
        // A downgrade between preflight and dispatch was rejected
        // before any effect. Retry through the legacy envelope.
        let status = exchange(context.clone(), Action::AgentStatus {}, 0).await;
        if status["state"] == "ok"
            && status.get("peer_wait_limit_ms").is_none()
            && let Some(input) = arguments["input"].as_object_mut()
        {
            input.remove("wait_ms_before_async");
            legacy_wait = true;
        }
        reply = exchange(
            context,
            Action::AgentInvoke {
                action,
                operation,
                arguments,
                peer_wait_ms: None,
            },
            0,
        )
        .await;
    }
    if legacy_wait && reply["value"]["notify"] == true {
        reply["value"]["waited_ms"] = json!(0);
        reply["value"]["wait_limit_ms"] = json!(0);
    }
    reply
}

async fn discover(arguments: &Value) -> Value {
    let action = match action("cowboy_read", arguments) {
        Ok(action) => action,
        Err(message) => {
            return json!({"state":"error","error":{"code":"invalid_help","message":message}});
        }
    };
    let Ok(context) = wiring() else {
        return json!({"state":"error","error":{"code":"context_unavailable"}});
    };
    let timeout = action.wait_ms();
    exchange(context, action, timeout).await
}

pub async fn serve(args: McpArgs) -> anyhow::Result<()> {
    if args.binding_capabilities {
        println!(
            "{}",
            serde_json::to_string(&crate::mcp_binding::NativeBridgeCapabilities::current())?
        );
        return Ok(());
    }
    if let Some(path) = args.binding {
        return binding::serve(&path).await;
    }
    serve_io(tokio::io::stdin(), tokio::io::stdout(), available()).await
}

fn rpc_error(id: Value, code: i64, message: &str) -> Value {
    json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}})
}

async fn write_reply(
    output: &Mutex<impl AsyncWrite + Unpin>,
    reply: &Value,
) -> std::io::Result<()> {
    let mut bytes = serde_json::to_vec(reply)?;
    bytes.push(b'\n');
    let mut output = output.lock().await;
    output.write_all(&bytes).await?;
    output.flush().await
}

async fn confirm_inline_handoff(params: &Value, reply: &Value) {
    if params["name"] != "cowboy_execute" || params["arguments"]["action"] != "control.apply" {
        return;
    }
    let Some(operation) = params
        .pointer("/arguments/operation")
        .and_then(Value::as_str)
    else {
        return;
    };
    let Some(receipt) = reply
        .pointer("/result/content/0/text")
        .and_then(Value::as_str)
        .and_then(|text| serde_json::from_str::<Value>(text).ok())
    else {
        return;
    };
    if receipt["notify"] == "delivered_inline"
        && let Ok(context) = wiring()
    {
        let _ = exchange(
            context,
            Action::AgentInvoke {
                action: "control.peer_inline_handoff".into(),
                operation: Some(operation.to_owned()),
                arguments: json!({}),
                peer_wait_ms: None,
            },
            0,
        )
        .await;
    }
}

fn peer_wait_call(method: &str, params: &Value) -> bool {
    method == "tools/call"
        && params["name"] == "cowboy_execute"
        && params["arguments"]["action"]
            .as_str()
            .is_some_and(|action| {
                crate::managed_calls::protocol::peer_wait_requested(
                    action,
                    &params["arguments"]["arguments"],
                )
                .is_some_and(|wait| wait > 0)
            })
}

async fn serve_io(
    input: impl AsyncRead + Unpin,
    output: impl AsyncWrite + Unpin + Send + 'static,
    surface: Surface,
) -> anyhow::Result<()> {
    let output = std::sync::Arc::new(Mutex::new(output));
    let mut lines = BufReader::new(input);
    let mut tasks = tokio::task::JoinSet::new();
    let mut inline_calls =
        std::collections::HashMap::<String, tokio::sync::oneshot::Sender<()>>::new();
    loop {
        let mut line = Vec::new();
        let read = (&mut lines)
            .take(MAX_MESSAGE_BYTES as u64 + 1)
            .read_until(b'\n', &mut line)
            .await?;
        if read == 0 {
            break;
        }
        if read > MAX_MESSAGE_BYTES {
            // Drain this frame, without buffering it. Its suffix must never
            // become a new request (and could otherwise execute an action).
            while !line.ends_with(b"\n") {
                line.clear();
                if (&mut lines)
                    .take(MAX_MESSAGE_BYTES as u64 + 1)
                    .read_until(b'\n', &mut line)
                    .await?
                    == 0
                {
                    break;
                }
            }
            write_reply(
                &output,
                &rpc_error(Value::Null, -32600, "message too large"),
            )
            .await?;
            continue;
        }
        let Ok(message) = serde_json::from_slice::<Value>(&line) else {
            write_reply(&output, &rpc_error(Value::Null, -32700, "parse error")).await?;
            continue;
        };
        let valid_id = message
            .get("id")
            .is_none_or(|id| id.is_string() || id.is_i64() || id.is_u64());
        if !message.is_object()
            || message["jsonrpc"] != "2.0"
            || !message["method"].is_string()
            || !valid_id
        {
            write_reply(&output, &rpc_error(Value::Null, -32600, "invalid request")).await?;
            continue;
        }
        // Notifications never have replies. Cancellation does not roll back
        // domain writes; their original operation/receipt remains authoritative.
        let Some(id) = message.get("id").cloned() else {
            if message["method"] == "notifications/cancelled"
                && let Some(task) = inline_calls.remove(&message["params"]["requestId"].to_string())
            {
                let _ = task.send(());
            }
            continue;
        };
        if message
            .get("params")
            .is_some_and(|params| !params.is_object())
        {
            write_reply(&output, &rpc_error(id, -32602, "invalid params")).await?;
            continue;
        }
        let method = message
            .get("method")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        let params = message.get("params").cloned().unwrap_or(Value::Null);
        // Backpressure bounds both running requests and completed replies
        // waiting for stdout; idle servers still hold no gateway connection.
        while let Some(result) = tasks.try_join_next() {
            check_reply_task(result)?;
        }
        if tasks.len() >= MAX_IN_FLIGHT
            && let Some(result) = tasks.join_next().await
        {
            check_reply_task(result)?;
        }
        inline_calls.retain(|_, task| !task.is_closed());
        let inline_id = peer_wait_call(&method, &params).then(|| id.to_string());
        let output = std::sync::Arc::clone(&output);
        let surface = surface.clone();
        let cancellation = inline_id.map(|id| {
            let (cancel, receive) = tokio::sync::oneshot::channel();
            inline_calls.insert(id, cancel);
            receive
        });
        tasks.spawn(async move {
            let Some(handled) =
                cancellable_reply(cancellation, handle(&method, &params, surface)).await
            else {
                return Ok(());
            };
            let reply = match handled {
                Ok(result) => json!({"jsonrpc": "2.0", "id": id, "result": result}),
                Err((code, message)) => {
                    json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}})
                }
            };
            write_reply(&output, &reply).await?;
            confirm_inline_handoff(&params, &reply).await;
            Ok::<(), std::io::Error>(())
        });
    }
    for task in inline_calls.into_values() {
        let _ = task.send(());
    }
    while let Some(result) = tasks.join_next().await {
        check_reply_task(result)?;
    }
    Ok(())
}

async fn cancellable_reply<T>(
    cancelled: Option<tokio::sync::oneshot::Receiver<()>>,
    handle: impl std::future::Future<Output = T>,
) -> Option<T> {
    let Some(mut cancelled) = cancelled else {
        return Some(handle.await);
    };
    tokio::select! {
        biased;
        _ = &mut cancelled => None,
        handled = handle => Some(handled),
    }
}

fn check_reply_task(
    result: Result<std::io::Result<()>, tokio::task::JoinError>,
) -> anyhow::Result<()> {
    match result {
        Err(error) if error.is_cancelled() => Ok(()),
        result => Ok(result??),
    }
}

#[cfg(test)]
mod tests {
    #[tokio::test]
    async fn peer_wait_cancellation_ends_handling_and_leaves_started_replies_alone() {
        use super::*;
        let (cancel, receive) = tokio::sync::oneshot::channel();
        cancel.send(()).unwrap();
        assert_eq!(cancellable_reply(Some(receive), async { 1 }).await, None);
        let (cancel, receive) = tokio::sync::oneshot::channel();
        let (output, mut reader) = tokio::io::duplex(2);
        let reply = json!({"jsonrpc":"2.0","id":1,"result":"complete"});
        let expected = reply.clone();
        let writer = tokio::spawn(async move {
            let ready = cancellable_reply(Some(receive), async { reply })
                .await
                .unwrap();
            write_reply(&Mutex::new(output), &ready).await.unwrap();
        });
        // The pipe fits only two bytes, so the writer is mid-frame here.
        let mut frame = vec![0; 2];
        reader.read_exact(&mut frame).await.unwrap();
        assert!(cancel.send(()).is_err());
        reader.read_to_end(&mut frame).await.unwrap();
        writer.await.unwrap();
        assert_eq!(frame.last(), Some(&b'\n'));
        assert_eq!(serde_json::from_slice::<Value>(&frame).unwrap(), expected);
    }

    #[test]
    fn binding_capability_probe_is_explicit_and_excludes_serving() {
        use clap::Parser as _;
        #[derive(clap::Parser)]
        struct Cli {
            #[command(flatten)]
            args: super::McpArgs,
        }
        let probe = Cli::try_parse_from(["mcp", "--binding-capabilities"]).unwrap();
        assert!(probe.args.binding_capabilities);
        assert!(probe.args.binding.is_none());
        assert!(
            Cli::try_parse_from([
                "mcp",
                "--binding-capabilities",
                "--binding",
                "/private/descriptor"
            ])
            .is_err()
        );
        let normal = Cli::try_parse_from(["mcp"]).unwrap();
        assert!(!normal.args.binding_capabilities);
    }

    use super::*;

    #[test]
    fn json_render_help_passes_the_shim_topic_grammar() {
        let help = action("cowboy_read", &json!({"help": "widgets.json_render"})).unwrap();
        assert!(matches!(
            help, Action::AgentRead { code, .. } if code.contains("widgets.json_render")
        ));
    }

    #[test]
    fn a_help_read_keeps_the_callers_deadline() {
        let timeout = |args: Value| match action("cowboy_read", &args) {
            Ok(Action::AgentRead { timeout_ms, .. }) => Ok(timeout_ms),
            Ok(_) => panic!("not a read"),
            Err(message) => Err(message),
        };
        assert_eq!(
            timeout(json!({"help":"read","timeout_ms":100})),
            Ok(Some(100))
        );
        assert_eq!(timeout(json!({"help":"read"})), Ok(None));
        assert!(timeout(json!({"help":"read","timeout_ms":0})).is_err());
    }

    #[test]
    fn startup_discovery_survives_pending_grants_without_ignoring_protocol_floors() {
        for code in ["gateway_unavailable", "permission_denied"] {
            let surface = startup_surface(&json!({"state":"error","error":{"code":code}}));
            assert!(surface.enabled && surface.actions);
        }
        for code in [
            "unsupported_capability",
            "invalid_context",
            "invalid_argument",
        ] {
            let surface = startup_surface(&json!({"state":"error","error":{"code":code}}));
            assert!(!surface.enabled && !surface.actions);
        }
        let older = startup_surface(&json!({"state":"ok","actions":false}));
        assert!(older.enabled && !older.actions);
        let current = startup_surface(&json!({"state":"ok","actions":true}));
        assert!(current.enabled && current.actions);
    }

    async fn rpc_exchange(input: Vec<u8>) -> Vec<Value> {
        let (mut client, output) = tokio::io::duplex(4096);
        let server = tokio::spawn(serve_io(
            std::io::Cursor::new(input),
            output,
            Surface::from(true),
        ));
        let mut bytes = Vec::new();
        tokio::time::timeout(
            std::time::Duration::from_secs(5),
            client.read_to_end(&mut bytes),
        )
        .await
        .unwrap()
        .unwrap();
        server.await.unwrap().unwrap();
        bytes
            .split(|b| *b == b'\n')
            .filter(|line| !line.is_empty())
            .map(|line| serde_json::from_slice(line).unwrap())
            .collect()
    }

    #[tokio::test]
    async fn oversized_frames_cannot_turn_their_suffix_into_another_request() {
        let mut input = vec![b' '; MAX_MESSAGE_BYTES + 1];
        input.extend_from_slice(b"{\"jsonrpc\":\"2.0\",\"id\":\"suffix\",\"method\":\"ping\"}\n");
        input.extend_from_slice(b"{\"jsonrpc\":\"2.0\",\"id\":\"next\",\"method\":\"ping\"}\n");
        let replies = rpc_exchange(input).await;
        assert_eq!(replies.len(), 2);
        assert_eq!(replies[0]["error"]["code"], -32600);
        assert_eq!(replies[1], json!({"jsonrpc":"2.0","id":"next","result":{}}));
    }

    #[tokio::test]
    async fn malformed_requests_reply_and_notifications_stay_silent() {
        let mut input = b"{broken\n".to_vec();
        for value in [
            json!([]),
            json!({"id":1,"method":"ping"}),
            json!({"jsonrpc":"2.0","id":null,"method":"ping"}),
            json!({"jsonrpc":"2.0","id":{},"method":"ping"}),
            json!({"jsonrpc":"2.0","method":"notifications/initialized"}),
            json!({"jsonrpc":"2.0","id":2,"method":"ping","params":[]}),
            json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"unknown"}}),
            json!({"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"cowboy_read","arguments":{}}}),
        ] {
            input.extend(serde_json::to_vec(&value).unwrap());
            input.push(b'\n');
        }
        let replies = rpc_exchange(input).await;
        assert_eq!(replies.len(), 8);
        assert_eq!(replies[0]["error"]["code"], -32700);
        assert_eq!(
            replies
                .iter()
                .filter(|r| r["error"]["code"] == -32600)
                .count(),
            4
        );
        for id in [2, 3] {
            assert_eq!(
                replies.iter().find(|r| r["id"] == id).unwrap()["error"]["code"],
                -32602
            );
        }
        let result = &replies.iter().find(|r| r["id"] == 4).unwrap()["result"];
        assert_eq!(result["isError"], true);
        let value: Value =
            serde_json::from_str(result["content"][0]["text"].as_str().unwrap()).unwrap();
        assert_eq!(value["error"]["code"], "invalid_argument");
    }

    #[tokio::test]
    async fn pipelined_requests_keep_every_response_under_backpressure() {
        let mut input = Vec::new();
        for id in 0..MAX_IN_FLIGHT * 4 {
            input.extend(
                serde_json::to_vec(&json!({"jsonrpc":"2.0","id":id,"method":"ping"})).unwrap(),
            );
            input.push(b'\n');
        }
        let mut replies = rpc_exchange(input).await;
        replies.sort_by_key(|v| v["id"].as_u64().unwrap());
        assert_eq!(replies.len(), MAX_IN_FLIGHT * 4);
        for (id, reply) in replies.iter().enumerate() {
            assert_eq!(reply, &json!({"jsonrpc":"2.0","id":id,"result":{}}));
        }
        let init = handle("initialize", &json!({"protocolVersion":"2025-11-25"}), true)
            .await
            .unwrap();
        assert_eq!(init["protocolVersion"], "2025-11-25");
        assert_eq!(
            handle("resources/templates/list", &json!({}), true)
                .await
                .unwrap(),
            json!({"resourceTemplates":[]})
        );
    }

    #[test]
    fn rejected_reads_name_the_broken_rule() {
        let message = |arguments: Value| action("cowboy_read", &arguments).unwrap_err();
        assert!(
            message(json!({"code": "return 1", "timeout_ms": 65000}))
                .contains("timeout_ms must be an integer from 1 to 60000")
        );
        assert!(message(json!({"code": "return 1", "language": "py"})).contains("ts or js"));
        assert!(message(json!({"code": "  "})).contains("code is empty"));
    }

    #[test]
    fn tool_arguments_become_validated_gateway_actions() {
        assert!(matches!(
            action("cowboy_status", &Value::Null),
            Ok(Action::AgentStatus {})
        ));
        assert!(matches!(
            action(
                "cowboy_read",
                &json!({"code": "return 1", "timeout_ms": 5000})
            ),
            Ok(Action::AgentRead { .. })
        ));
        for (name, arguments) in [
            ("cowboy_read", json!({})),
            (
                "cowboy_read",
                json!({"code": "return 1", "timeout_ms": 60001}),
            ),
            ("cowboy_read", json!({"code": "return 1", "language": "py"})),
            ("cowboy_read", json!({"code": "return 1", "kind": "start"})),
            ("cowboy_read", json!({"code": "x".repeat(32 * 1024 + 1)})),
            ("cowboy_status", json!({"parent_session_id": "victim"})),
            ("other", json!({})),
        ] {
            assert!(action(name, &arguments).is_err(), "{name} {arguments}");
        }
    }

    #[test]
    fn results_are_one_compact_text_block() {
        let ok = tool_result(json!({"schema":1,"state":"ok","value":{"a":1}}));
        assert_eq!(
            ok,
            json!({"content":[{"type":"text","text":"{\"a\":1}"}],"isError":false})
        );
        let logged = tool_result(json!({"schema":1,"state":"ok","value":1,"logs":"x\n"}));
        let text: Value =
            serde_json::from_str(logged["content"][0]["text"].as_str().unwrap()).unwrap();
        assert_eq!(text, json!({"value":1,"logs":"x\n"}));
        let failed = tool_result(json!({"schema":1,"state":"error","error":{"code":"timeout"}}));
        assert_eq!(failed["isError"], true);
        let text: Value =
            serde_json::from_str(failed["content"][0]["text"].as_str().unwrap()).unwrap();
        assert_eq!(text, json!({"state":"error","error":{"code":"timeout"}}));
    }

    #[tokio::test]
    async fn outside_a_session_nothing_is_advertised() {
        let list = handle("tools/list", &Value::Null, false).await.unwrap();
        assert_eq!(list, json!({"tools": []}));
        let init = handle("initialize", &json!({"protocolVersion":"2025-03-26"}), true)
            .await
            .unwrap();
        assert_eq!(init["protocolVersion"], "2025-03-26");
        assert!(
            handle("resources/read", &json!({"uri": SDK_URI}), false)
                .await
                .is_err()
        );
        assert!(
            handle("tools/call", &json!({"name":"cowboy_status"}), false)
                .await
                .is_err()
        );
    }

    #[tokio::test]
    async fn discovery_uses_the_controller_and_older_machines_keep_only_read_tools() {
        let old = Surface {
            enabled: true,
            actions: false,
            commands: false,
            orchestrator_accepted: false,
            subagents_enabled: false,
            subagents_worktrees: false,
            swarm_enabled: false,
            workflows_enabled: false,
            launch_profile: LaunchProfile::default(),
        };
        let init_old = handle("initialize", &json!({}), old.clone()).await.unwrap();
        assert_eq!(
            init_old["capabilities"]["experimental"]["cowboyCommands"]["enabled"],
            false
        );
        assert_eq!(
            init_old["capabilities"]["experimental"]["cowboyOrchestrator"]["accepted"],
            false
        );
        assert_eq!(
            init_old["capabilities"]["experimental"]["cowboySubagents"]["enabled"],
            false
        );
        assert_eq!(
            init_old["capabilities"]["experimental"]["cowboySubagents"]["worktrees"],
            false
        );
        assert_eq!(
            init_old["capabilities"]["experimental"]["cowboySwarm"]["enabled"],
            false
        );
        assert_eq!(
            init_old["capabilities"]["experimental"]["cowboyWorkflows"]["enabled"],
            false
        );
        let with_cmd = startup_surface(&json!({
            "state": "ok",
            "actions": true,
            "commands": {"enabled": true},
            "orchestrator_accepted": true,
            "subagents": {"enabled": true, "worktrees": true},
            "swarm": {"enabled": true},
            "workflows": {"enabled": true}
        }));
        assert!(with_cmd.commands);
        assert!(with_cmd.orchestrator_accepted);
        assert!(with_cmd.subagents_enabled);
        assert!(with_cmd.subagents_worktrees);
        assert!(with_cmd.swarm_enabled);
        assert!(with_cmd.workflows_enabled);
        let init_cmd = handle("initialize", &json!({}), with_cmd).await.unwrap();
        assert_eq!(
            init_cmd["capabilities"]["experimental"]["cowboyCommands"]["enabled"],
            true
        );
        assert_eq!(
            init_cmd["capabilities"]["experimental"]["cowboyOrchestrator"]["accepted"],
            true
        );
        assert_eq!(
            init_cmd["capabilities"]["experimental"]["cowboySubagents"]["enabled"],
            true
        );
        assert_eq!(
            init_cmd["capabilities"]["experimental"]["cowboySubagents"]["worktrees"],
            true
        );
        assert_eq!(
            init_cmd["capabilities"]["experimental"]["cowboySwarm"]["enabled"],
            true
        );
        assert_eq!(
            init_cmd["capabilities"]["experimental"]["cowboyWorkflows"]["enabled"],
            true
        );
        let list = handle("tools/list", &Value::Null, old.clone())
            .await
            .unwrap();
        assert_eq!(list["tools"].as_array().unwrap().len(), 2);
        let modern = handle("tools/list", &Value::Null, true).await.unwrap();
        assert_eq!(modern["tools"].as_array().unwrap().len(), 4);
        let bytes = serde_json::to_vec(&modern["tools"]).unwrap().len() + INSTRUCTIONS.len();
        assert!(bytes < 4096, "resident definitions: {bytes} UTF-8 bytes");
        eprintln!("Cowboy resident definitions and instructions: {bytes} UTF-8 bytes (not tokens)");
        let help = action("cowboy_read", &json!({"help":"future_topic"})).unwrap();
        assert!(
            matches!(help, Action::AgentRead {code,..} if code == "return await cowboy.api.help(\"future_topic\");")
        );
        // Agents attach timeout_ms to every read; help still runs, and
        // malformed reads say what was wrong instead of a bare code.
        assert!(action("cowboy_read", &json!({"help":"calls","timeout_ms":15000})).is_ok());
        let err = action("cowboy_read", &json!({"code":"return 1","revision":"abc"})).unwrap_err();
        assert!(err.contains("unknown field `revision`"), "{err}");
        let err = action("cowboy_read", &json!({})).unwrap_err();
        assert!(err.contains("missing field `code`"), "{err}");
        let unavailable = handle("tools/call", &json!({"name":"cowboy_execute","arguments":{"action":"review.start","arguments":{},"operation":"test"}}), old).await.unwrap();
        assert_eq!(unavailable["isError"], true);
        for arguments in [
            json!({"help":"actions","code":"return 1"}),
            json!({"help":"x\"); return process.env; //"}),
        ] {
            assert_eq!(
                handle(
                    "tools/call",
                    &json!({"name":"cowboy_read","arguments":arguments}),
                    true
                )
                .await
                .unwrap()["isError"],
                true
            );
        }
        assert!(matches!(
            action(
                "cowboy_execute",
                &json!({"action":"review.start","arguments":{},"operation":"review-1"})
            ),
            Ok(Action::AgentInvoke {
                operation: Some(_),
                ..
            })
        ));
        assert!(matches!(
            action(
                "cowboy_receipt",
                &json!({"domain":"documents","operation":"edit-1"})
            ),
            Ok(Action::AgentInvoke {
                operation: None,
                ..
            })
        ));
        for arguments in [
            json!({"action":"shell/exec","arguments":{},"operation":"x"}),
            json!({"action":"review.start","arguments":{},"operation":"../x"}),
            json!({"action":"review.start","arguments":[],"operation":"x"}),
        ] {
            assert!(action("cowboy_execute", &arguments).is_err());
        }
        assert!(
            action(
                "cowboy_execute",
                &json!({"action":"future.operation","arguments":{},"operation":"x"})
            )
            .is_ok()
        );
        assert!(
            action(
                "cowboy_receipt",
                &json!({"domain":"future","operation":"x"})
            )
            .is_ok()
        );
        assert!(matches!(
            action(
                "cowboy_execute",
                &json!({"action":"accounts.login_start","arguments":{},"operation":"login-1"})
            ),
            Ok(Action::AgentInvoke {
                operation: Some(_),
                ..
            })
        ));
        assert!(matches!(
            action(
                "cowboy_receipt",
                &json!({"domain":"logins","operation":"login-1"})
            ),
            Ok(Action::AgentInvoke {
                operation: None,
                ..
            })
        ));
        assert!(matches!(
            action(
                "cowboy_execute",
                &json!({"action":"accounts.login_cancel","arguments":{},"operation":"login-1"})
            ),
            Ok(Action::AgentInvoke { action, operation: Some(operation), .. })
                if action == "accounts.login_cancel" && operation == "login-1"
        ));
    }

    #[test]
    fn revocation_retry_uses_existing_execute_tool() {
        assert!(matches!(
            action("cowboy_execute", &json!({
                "action":"accounts.reconcile", "arguments":{}, "operation":"revoke-1"
            })),
            Ok(Action::AgentInvoke { action, operation: Some(operation), .. })
                if action == "accounts.reconcile" && operation == "revoke-1"
        ));
        for name in ["accounts.transition_plan", "accounts.transition_reconcile"] {
            assert!(matches!(
                action("cowboy_execute", &json!({
                    "action":name,"arguments":{},"operation":"move-1"
                })),
                Ok(Action::AgentInvoke { action, operation: Some(operation), .. })
                    if action == name && operation == "move-1"
            ));
        }
    }

    #[tokio::test]
    async fn launch_descriptor_v2_compact_profile_survives_gateway_outage_and_comma_help() {
        let mut surface = Surface::from(true);
        surface.launch_profile = LaunchProfile {
            profile: Some("v2_compact".to_owned()),
            catalog_digest: Some("sha256:digest123".to_owned()),
            min_shim_version: Some("0.1.0".to_owned()),
        };
        assert!(surface.launch_profile.validate_shim_version());

        let init = handle(
            "initialize",
            &json!({"protocolVersion":"2025-06-18"}),
            surface.clone(),
        )
        .await
        .unwrap();
        assert_eq!(init["instructions"], V2_COMPACT_INSTRUCTIONS);
        assert_eq!(
            init["capabilities"]["experimental"]["cowboyMcpProfile"]["profile"],
            "v2_compact"
        );
        let listed = handle("tools/list", &json!({}), surface).await.unwrap();
        let read_tool = listed["tools"]
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["name"] == "cowboy_read")
            .unwrap();
        assert_eq!(read_tool["description"], V2_COMPACT_READ_DESCRIPTION);

        // Comma-batched help topic passes validation cleanly.
        assert!(matches!(
            action("cowboy_read", &json!({"help": "calls,review"})),
            Ok(Action::AgentRead { code, .. }) if code.contains("calls,review")
        ));
    }
}
