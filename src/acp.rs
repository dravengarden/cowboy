//! ACP client backend.
//!
//! cowboy is the ACP *client* (design §2): it drives each agent (the ACP
//! *server*) over stdio. This module is the only place that touches the
//! `agent-client-protocol` crate, so a crate bump is contained here.
//!
//! The crate is built around role-typed connections
//! ([`agent_client_protocol::Client`]/[`Agent`] markers + [`ConnectionTo`]).
//! `connect_with` runs the handshake + command loop in `run_session`; incoming
//! `session/update` notifications and permission requests are handled by the
//! `on_receive_*` closures, which translate each ACP `SessionUpdate` into a
//! normalized [`crate::core::Event`] on the shared [`Hub`]. Commands flow in
//! over a `Send` channel ([`AgentCommand`]).
//!
//! Everything here is `Send`: the crate dispatches handlers and `cx.spawn`ed
//! tasks on its own executor (driven by the `connect_with` future), and those
//! require `Send` futures. The shared `Hub` is already `Arc`-backed; the small
//! per-session client state ([`ClientState`]) uses `Arc` + `Mutex`/atomics.

#![warn(clippy::pedantic)]
#![allow(
    clippy::missing_errors_doc,
    clippy::missing_panics_doc,
    clippy::must_use_candidate
)]

use parking_lot::Mutex;
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

// ACP's stable wire schema lives under `schema::v1::`; SDK major versions do
// not change that protocol version. `ProtocolVersion` stays at the
// version-agnostic schema root and the `Agent`/`Client` traits at the crate root.
use agent_client_protocol::schema::ProtocolVersion;
use agent_client_protocol::schema::v1::{
    CancelNotification, ClientCapabilities, ClientNotification, ClientSessionCapabilities,
    CompactionCapabilities, CompleteElicitationNotification, ContentBlock,
    CreateElicitationRequest, CreateElicitationResponse, ElicitationAction,
    ElicitationCapabilities, ElicitationFormCapabilities, ElicitationMode, ElicitationScope,
    ElicitationUrlCapabilities, ExtNotification, ForkSessionRequest, InitializeRequest,
    LoadSessionRequest, Meta, NewSessionRequest, NoticeCapabilities, PermissionOption,
    PermissionOptionId, PermissionOptionKind, PromptRequest, RequestPermissionOutcome,
    RequestPermissionRequest, RequestPermissionResponse, ResumeSessionRequest,
    SelectedPermissionOutcome, SessionConfigKind, SessionConfigOption, SessionConfigOptionValue,
    SessionConfigSelectOption, SessionConfigSelectOptions, SessionId, SessionModeId,
    SessionNotification, SessionUpdate, SetSessionConfigOptionRequest, SetSessionModeRequest,
    SubagentCapabilities,
};
use agent_client_protocol::{
    Agent, ByteStreams, Client, ConnectionTo, Error, ErrorCode, JsonRpcNotification,
    JsonRpcRequest, JsonRpcResponse,
};
use anyhow::{Context, Result};
use tokio::io::{AsyncBufReadExt as _, BufReader};
use tokio::process::Command;
use tokio::sync::{mpsc, oneshot, watch};
use tokio_util::compat::{TokioAsyncReadCompatExt, TokioAsyncWriteCompatExt};

use crate::agent_model::{Event, SessionUsage, Status};
use crate::agent_sink::AgentSink;
use crate::cgroup;
use crate::provider::LaunchSpec;

/// Maximum time allowed for each distinct ACP startup phase. The watchdog
/// resets when the agent advances from initialize to session establishment and
/// then startup configuration, so a slow but progressing launch is not charged
/// against one opaque deadline.
pub const STARTUP_PHASE_TIMEOUT: Duration = Duration::from_mins(1);
const RESUME_PHASE_TIMEOUT: Duration = Duration::from_mins(4);
// A new session of a remote-execution binding initializes its Provider over the
// Machine link to the target. A transient link stall must not turn into a
// startup failure; a genuinely hung agent is still bounded.
const NEW_PHASE_TIMEOUT: Duration = Duration::from_mins(3);
const CODEX_FULL_ACCESS_CONFIG_ID: &str = "mode";
const CODEX_FULL_ACCESS_CONFIG_VALUE: &str = "agent-full-access";
const CLAUDE_EMPTY_STREAM_MESSAGE: &str = "API Error: Stream ended without receiving any events";
const GROK_SESSION_CONFIG_META: &str = "x.ai/sessionConfig";
const GROK_MODEL_CONFIG_ID: &str = "model";
const GROK_REASONING_CONFIG_ID: &str = "reasoning_effort";
const GROK_SESSION_MODE_CONFIG_ID: &str = "session_mode";
const GROK_PERMISSION_CONFIG_ID: &str = "permission_mode";
const GROK_PERMISSION_NOTIFICATION: &str = "_x.ai/yolo_mode_changed";
const GROK_SESSION_INFO_TIMEOUT: Duration = Duration::from_secs(5);
/// How often the prompt watchdog re-checks a `Busy` turn for a wedge.
const WATCHDOG_TICK: Duration = Duration::from_secs(15);
/// No agent-streamed turn progress for this long, with no pending human
/// permission, is a wedge. 15 minutes is three times the old 5-minute
/// first-token window that false-ended a live query. Live Codex exec output
/// and tool updates reset the clock. A silent `pending` tool is not immunity:
/// Grok `exit_plan_mode` sits in that state until the host confirms, and
/// treating it as live work latched sessions Busy for a day.
const WATCHDOG_IDLE: Duration = Duration::from_mins(15);
/// After sending Cancel, keep awaiting the prompt future this long before
/// SIGKILL-ing the agent cgroup. Must exceed agent-acp's own cancel floor
/// (~30s). Dropping the future earlier crashed the connection.
const WATCHDOG_CANCEL_GRACE: Duration = Duration::from_mins(1);

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum GrokPermissionMode {
    Default,
    Auto,
    AlwaysApprove,
}

impl GrokPermissionMode {
    fn parse(value: &str) -> Option<Self> {
        match value {
            "default" | "ask" => Some(Self::Default),
            "auto" => Some(Self::Auto),
            "always-approve" => Some(Self::AlwaysApprove),
            _ => None,
        }
    }

    const fn id(self) -> &'static str {
        match self {
            Self::Default => "default",
            Self::Auto => "auto",
            Self::AlwaysApprove => "always-approve",
        }
    }

    const fn yolo_mode(self) -> bool {
        matches!(self, Self::AlwaysApprove)
    }

    const fn auto_mode(self) -> bool {
        matches!(self, Self::Auto)
    }
}

fn permission_auto_approve_enabled(
    provider_id: &str,
    system_session: bool,
    codex_full_access: bool,
    grok_permission_mode: GrokPermissionMode,
) -> bool {
    system_session
        || (crate::provider::uses_config_full_access(provider_id) && codex_full_access)
        || (crate::provider::uses_xai_session_extensions(provider_id)
            && matches!(grok_permission_mode, GrokPermissionMode::AlwaysApprove))
}

fn preferred_allow_option(options: &[PermissionOption]) -> Option<&PermissionOption> {
    options
        .iter()
        .find(|option| matches!(option.kind, PermissionOptionKind::AllowAlways))
        .or_else(|| {
            options
                .iter()
                .find(|option| matches!(option.kind, PermissionOptionKind::AllowOnce))
        })
}

fn grok_permission_option(current: GrokPermissionMode) -> SessionConfigOption {
    SessionConfigOption::select(
        GROK_PERMISSION_CONFIG_ID,
        "Permission",
        current.id(),
        vec![
            SessionConfigSelectOption::new("default", "Default (Ask)")
                .description("Ask before sensitive tool calls"),
            SessionConfigSelectOption::new("auto", "Auto")
                .description("Automatically approve safe actions"),
            SessionConfigSelectOption::new("always-approve", "Always Approve")
                .description("Run tools without ordinary permission prompts"),
        ],
    )
}

fn grok_permission_notification(mode: GrokPermissionMode) -> ClientNotification {
    let params = serde_json::json!({
        "yolo_mode": mode.yolo_mode(),
        "auto_mode": mode.auto_mode(),
        "permission_mode": mode.id(),
    });
    ClientNotification::ExtNotification(ExtNotification::new(
        GROK_PERMISSION_NOTIFICATION,
        serde_json::value::to_raw_value(&params)
            .expect("serialize Grok permission mode notification")
            .into(),
    ))
}

// Grok Build exposes the unstable ACP model-switch request as
// `session/set_model`. Keep this wire-only compatibility type local so a future
// schema upgrade can delete it without changing Cowboy's provider-independent
// command contract.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, JsonRpcRequest)]
#[request(method = "session/set_model", response = GrokSetSessionModelResponse)]
#[serde(rename_all = "camelCase")]
struct GrokSetSessionModelRequest {
    session_id: SessionId,
    model_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none", rename = "_meta")]
    meta: Option<Meta>,
}

#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize, JsonRpcResponse)]
#[serde(rename_all = "camelCase")]
struct GrokSetSessionModelResponse {
    #[serde(default, skip_serializing_if = "Option::is_none", rename = "_meta")]
    meta: Option<Meta>,
}

// Grok Build does not emit ACP's standard `usage_update`. The logical
// `x.ai/session/info` extension exposes the authoritative context snapshot
// without running a model turn. ACP v1 prefixes extension methods with `_` on
// the wire, so keep that compatibility detail local here.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, JsonRpcRequest)]
#[request(method = "_x.ai/session/info", response = GrokSessionInfoResponse)]
#[serde(rename_all = "camelCase")]
struct GrokSessionInfoRequest {
    session_id: SessionId,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, JsonRpcResponse)]
#[serde(rename_all = "camelCase")]
struct GrokSessionInfoResponse {
    result: Option<GrokSessionInfo>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    error: Option<serde_json::Value>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct GrokSessionInfo {
    context: GrokContextInfo,
    #[serde(flatten)]
    extra: HashMap<String, serde_json::Value>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct GrokContextInfo {
    used: u64,
    total: u64,
    #[serde(flatten)]
    extra: HashMap<String, serde_json::Value>,
}

#[derive(Clone, Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct GrokRawConfigOption {
    id: String,
    category: String,
    label: String,
    #[serde(default)]
    description: Option<String>,
    selected: bool,
    #[serde(skip)]
    wire_value: Option<String>,
}

#[derive(Clone, Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct GrokInitializeModelState {
    current_model_id: String,
    available_models: Vec<GrokInitializeModel>,
}

#[derive(Clone, Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct GrokInitializeModel {
    model_id: String,
    name: String,
    #[serde(default)]
    description: Option<String>,
    #[serde(default, rename = "_meta")]
    meta: Option<serde_json::Value>,
}

#[derive(Clone, Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct GrokInitializeEffort {
    id: String,
    #[serde(default)]
    value: Option<String>,
    label: String,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    default: bool,
}

#[derive(Clone, Debug)]
struct GrokSessionConfig {
    options: Vec<GrokRawConfigOption>,
    efforts_by_model: HashMap<String, Vec<GrokRawConfigOption>>,
}

impl GrokSessionConfig {
    fn from_metadata(session_meta: Option<&Meta>, initialize_meta: Option<&Meta>) -> Option<Self> {
        let mut session_options = session_meta
            .and_then(|meta| meta.get(GROK_SESSION_CONFIG_META))
            .and_then(|config| config.get("options"))
            .cloned()
            .and_then(|options| serde_json::from_value::<Vec<GrokRawConfigOption>>(options).ok())
            .unwrap_or_default();
        let model_state = initialize_meta
            .and_then(|meta| meta.get("modelState"))
            .cloned()
            .and_then(|state| serde_json::from_value::<GrokInitializeModelState>(state).ok());
        let mut initialize_options = Vec::new();
        let mut efforts_by_model = HashMap::new();
        if let Some(state) = model_state {
            for model in state.available_models {
                let selected = model.model_id == state.current_model_id;
                initialize_options.push(GrokRawConfigOption {
                    id: model.model_id.clone(),
                    category: "model".to_owned(),
                    label: model.name,
                    description: model.description,
                    selected,
                    wire_value: None,
                });
                let current_effort = model
                    .meta
                    .as_ref()
                    .and_then(|meta| meta.get("reasoningEffort"))
                    .and_then(serde_json::Value::as_str);
                let efforts = model
                    .meta
                    .as_ref()
                    .and_then(|meta| meta.get("reasoningEfforts"))
                    .cloned()
                    .and_then(|efforts| {
                        serde_json::from_value::<Vec<GrokInitializeEffort>>(efforts).ok()
                    })
                    .unwrap_or_default()
                    .into_iter()
                    .map(|effort| {
                        let wire_value = effort.value.unwrap_or_else(|| effort.id.clone());
                        GrokRawConfigOption {
                            selected: current_effort == Some(wire_value.as_str())
                                || (current_effort.is_none() && effort.default),
                            id: effort.id,
                            category: "mode".to_owned(),
                            label: effort.label,
                            description: effort.description,
                            wire_value: Some(wire_value),
                        }
                    })
                    .collect::<Vec<_>>();
                if !efforts.is_empty() {
                    efforts_by_model.insert(model.model_id, efforts);
                }
            }
        }
        if session_options.is_empty() {
            session_options = initialize_options;
        }
        let selected_model = session_options
            .iter()
            .find(|option| option.category == "model" && option.selected)
            .map(|option| option.id.clone());
        if let Some(efforts) = selected_model
            .as_ref()
            .and_then(|model| efforts_by_model.get(model))
        {
            for option in session_options
                .iter_mut()
                .filter(|option| option.category == "mode")
            {
                option.wire_value = efforts
                    .iter()
                    .find(|effort| effort.id == option.id)
                    .and_then(|effort| effort.wire_value.clone());
            }
        }
        if !session_options
            .iter()
            .any(|option| option.category == "mode")
            && let Some(efforts) = selected_model
                .as_ref()
                .and_then(|model| efforts_by_model.get(model))
        {
            session_options.extend(efforts.clone());
        }
        (!session_options.is_empty()).then_some(Self {
            options: session_options,
            efforts_by_model,
        })
    }

    fn selected(&self, category: &str) -> Option<&str> {
        self.options
            .iter()
            .find(|option| option.category == category && option.selected)
            .map(|option| option.id.as_str())
    }

    fn selected_wire_value(&self, category: &str) -> Option<&str> {
        self.options
            .iter()
            .find(|option| option.category == category && option.selected)
            .map(|option| option.wire_value.as_deref().unwrap_or(&option.id))
    }

    fn select(&mut self, category: &str, id: &str) -> bool {
        if !self
            .options
            .iter()
            .any(|option| option.category == category && option.id == id)
        {
            return false;
        }
        for option in &mut self.options {
            if option.category == category {
                option.selected = option.id == id;
            }
        }
        true
    }

    fn select_model(&mut self, id: &str) -> bool {
        let current_effort = self.selected("mode").map(str::to_owned);
        if !self.select("model", id) {
            return false;
        }
        let Some(mut efforts) = self.efforts_by_model.get(id).cloned() else {
            // Reasoning support is model-specific. Never carry the previous
            // model's menu (or wire value) into a model that advertises none.
            self.options.retain(|option| option.category != "mode");
            return true;
        };
        let selected = current_effort
            .as_ref()
            .filter(|current| efforts.iter().any(|effort| &effort.id == *current))
            .cloned()
            .or_else(|| {
                efforts
                    .iter()
                    .find(|effort| effort.selected)
                    .map(|effort| effort.id.clone())
            })
            .or_else(|| efforts.first().map(|effort| effort.id.clone()));
        for effort in &mut efforts {
            effort.selected = selected.as_deref() == Some(effort.id.as_str());
        }
        self.options.retain(|option| option.category != "mode");
        self.options.extend(efforts);
        true
    }

    fn cowboy_options(&self) -> Vec<SessionConfigOption> {
        [
            ("model", GROK_MODEL_CONFIG_ID, "Model"),
            ("mode", GROK_REASONING_CONFIG_ID, "Reasoning"),
        ]
        .into_iter()
        .filter_map(|(category, config_id, label)| {
            let choices = self
                .options
                .iter()
                .filter(|option| option.category == category)
                .map(|option| {
                    SessionConfigSelectOption::new(option.id.clone(), option.label.clone())
                        .description(option.description.clone())
                })
                .collect::<Vec<_>>();
            if choices.is_empty() {
                return None;
            }
            let selected = self
                .selected(category)
                .map(str::to_owned)
                .or_else(|| choices.first().map(|choice| choice.value.0.to_string()))?;
            Some(SessionConfigOption::select(
                config_id, label, selected, choices,
            ))
        })
        .collect()
    }
}

fn grok_cowboy_options(
    config: Option<&GrokSessionConfig>,
    permission_mode: GrokPermissionMode,
    mode_config_id: Option<&'static str>,
    mode_select: Option<&[SessionConfigSelectOption]>,
    current_session_mode: Option<&str>,
) -> Vec<SessionConfigOption> {
    let mut options = Vec::new();
    if let (Some(config_id), Some(choices), Some(current)) =
        (mode_config_id, mode_select, current_session_mode)
    {
        options.push(SessionConfigOption::select(
            config_id,
            "Mode",
            current.to_owned(),
            choices.to_vec(),
        ));
    }
    options.push(grok_permission_option(permission_mode));
    if let Some(config) = config {
        options.extend(config.cowboy_options());
    }
    options
}

fn grok_model_request(
    session_id: SessionId,
    model_id: String,
    reasoning_effort: Option<&str>,
) -> GrokSetSessionModelRequest {
    let meta = reasoning_effort.map(|effort| {
        let mut meta = Meta::new();
        meta.insert("reasoningEffort".to_owned(), serde_json::json!(effort));
        meta
    });
    GrokSetSessionModelRequest {
        session_id,
        model_id,
        meta,
    }
}

fn observed_at_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |duration| {
            i64::try_from(duration.as_millis()).unwrap_or(i64::MAX)
        })
}

fn grok_session_usage(
    response: &GrokSessionInfoResponse,
    observed_at_ms: i64,
) -> Option<SessionUsage> {
    let info = response.result.as_ref()?;
    (info.context.total > 0).then(|| SessionUsage {
        used: info.context.used,
        size: info.context.total,
        raw: serde_json::to_value(response).unwrap_or(serde_json::Value::Null),
        observed_at_ms,
        compacted_at_ms: None,
    })
}

async fn run_grok_usage_refresh_queue(
    cx: ConnectionTo<Agent>,
    sink: Arc<dyn AgentSink>,
    session_id: String,
    acp_id: SessionId,
    mut refreshes: mpsc::UnboundedReceiver<()>,
) -> Result<(), Error> {
    // Serialize snapshots so an older request cannot arrive after and replace
    // a post-turn or post-model-change value. Unsupported/older Grok CLIs are
    // intentionally a quiet compatibility fallback, never a user-facing turn
    // or runtime error.
    while refreshes.recv().await.is_some() {
        let request = GrokSessionInfoRequest {
            session_id: acp_id.clone(),
        };
        match tokio::time::timeout(
            GROK_SESSION_INFO_TIMEOUT,
            cx.send_request(request).block_task(),
        )
        .await
        {
            Ok(Ok(response)) => {
                if response.error.is_some() {
                    tracing::debug!(
                        session = %session_id,
                        error = ?response.error,
                        "Grok session info returned an extension error"
                    );
                } else if let Some(usage) = grok_session_usage(&response, observed_at_ms()) {
                    sink.set_session_usage(&session_id, usage);
                } else {
                    tracing::debug!(
                        session = %session_id,
                        "Grok session info did not include a usable context window"
                    );
                }
            }
            Ok(Err(error)) => {
                tracing::debug!(
                    session = %session_id,
                    error = ?error,
                    "Grok session info is unavailable"
                );
            }
            Err(_) => {
                tracing::debug!(
                    session = %session_id,
                    timeout_seconds = GROK_SESSION_INFO_TIMEOUT.as_secs(),
                    "Grok session info timed out"
                );
            }
        }
    }
    Ok(())
}

#[derive(Debug)]
struct GrokConfigChange {
    config_id: String,
    requested: String,
}

#[derive(Debug)]
struct ConfigChange {
    config_id: String,
    value: serde_json::Value,
}

type ConfigFence = watch::Receiver<Option<Result<(), String>>>;

/// A prompt snapshots the latest submitted mutation for each option. Queue
/// acceptance is not an ACP acknowledgement; only a completed mutation opens
/// its fence. Dropping a queued/spawned mutation fails closed.
struct ConfigCompletion(watch::Sender<Option<Result<(), String>>>);

impl ConfigCompletion {
    fn new() -> (Self, ConfigFence) {
        let (tx, rx) = watch::channel(None);
        (Self(tx), rx)
    }

    fn finish(self, result: Result<(), String>) {
        self.0.send_replace(Some(result));
    }
}

impl Drop for ConfigCompletion {
    fn drop(&mut self) {
        self.0.send_if_modified(|result| {
            if result.is_some() {
                return false;
            }
            *result = Some(Err("configuration change did not complete".to_owned()));
            true
        });
    }
}

struct TrackedConfig<T> {
    change: T,
    completion: ConfigCompletion,
}

async fn wait_config_fences(fences: Vec<ConfigFence>) -> Result<(), String> {
    for mut fence in fences {
        fence
            .wait_for(Option::is_some)
            .await
            .map_err(|_| "configuration queue closed".to_owned())?
            .as_ref()
            .expect("completed config fence")
            .clone()?;
    }
    Ok(())
}

/// Run configuration mutations in submission order.
///
/// ACP replies contain the provider's *whole* config snapshot. Sending two
/// `session/set_config_option` requests concurrently therefore lets the older
/// snapshot race the newer one back into Cowboy (a preset changes model and
/// reasoning effort together). Keep the command loop responsive with a FIFO,
/// but never start request N+1 until request N's authoritative snapshot has
/// arrived.
async fn run_serial_config_queue<T, F, Fut>(
    mut changes: mpsc::UnboundedReceiver<T>,
    mut apply: F,
) -> Result<(), Error>
where
    F: FnMut(T) -> Fut,
    Fut: Future<Output = Result<(), Error>>,
{
    while let Some(change) = changes.recv().await {
        apply(change).await?;
    }
    Ok(())
}

async fn run_config_queue(
    cx: ConnectionTo<Agent>,
    state: Arc<ClientState>,
    acp_id: SessionId,
    changes: mpsc::UnboundedReceiver<TrackedConfig<ConfigChange>>,
) -> Result<(), Error> {
    run_serial_config_queue(changes, move |TrackedConfig { change, completion }| {
        let cx = cx.clone();
        let state = Arc::clone(&state);
        let acp_id = acp_id.clone();
        async move {
            let ConfigChange { config_id, value } = change;
            let config_value = match session_config_value(&value) {
                Ok(value) => value,
                Err(error) => {
                    state.sink.broadcast_error(
                        Some(state.session_id.clone()),
                        format!("set {config_id}: {error}"),
                    );
                    return Ok(());
                }
            };
            let request =
                SetSessionConfigOptionRequest::new(acp_id, config_id.clone(), config_value);
            match cx.send_request(request).block_task().await {
                Ok(response) => {
                    if config_id == CODEX_FULL_ACCESS_CONFIG_ID {
                        let selected = codex_full_access_selected(&response.config_options);
                        state.codex_full_access.store(selected, Ordering::SeqCst);
                    }
                    match serde_json::to_value(response.config_options) {
                        Ok(options) => {
                            let confirmed = options.as_array().is_some_and(|options| {
                                options.iter().any(|option| {
                                    option.get("id").and_then(serde_json::Value::as_str)
                                        == Some(config_id.as_str())
                                        && crate::native_configuration::confirmed(option, &value)
                                })
                            });
                            state.sink.set_config_options(
                                &state.session_id,
                                visible_config_options(&state, options),
                            );
                            if !confirmed {
                                completion
                                    .finish(Err(format!("provider did not confirm {config_id}")));
                                return Ok(());
                            }
                        }
                        Err(error) => {
                            tracing::warn!(error = %error, "serializing set config response");
                            return Ok(());
                        }
                    }
                    completion.finish(Ok(()));
                }
                // A preference for an option this session does not offer, such
                // as a default agent where the workspace defines none, has
                // nothing to apply: it must not block the turn behind it.
                Err(error) if is_absent_config_option(&error) => {
                    tracing::warn!(%config_id, %error, "skipping an unavailable config option");
                    completion.finish(Ok(()));
                }
                Err(error) => {
                    let detail = format!("set {config_id}: {error}");
                    state
                        .sink
                        .broadcast_error(Some(state.session_id.clone()), detail.clone());
                    completion.finish(Err(detail));
                }
            }
            Ok(())
        }
    })
    .await
}

fn is_absent_config_option(error: &Error) -> bool {
    error.to_string().contains("Unknown config option")
}

#[allow(clippy::too_many_arguments)]
async fn run_grok_config_queue(
    cx: ConnectionTo<Agent>,
    sink: Arc<dyn AgentSink>,
    session_id: String,
    acp_id: SessionId,
    grok_config: Arc<Mutex<Option<GrokSessionConfig>>>,
    current_permission_mode: Arc<Mutex<GrokPermissionMode>>,
    current_session_mode: Arc<Mutex<Option<String>>>,
    mode_config_id: Option<&'static str>,
    mode_select: Option<Vec<SessionConfigSelectOption>>,
    usage_refresh: mpsc::UnboundedSender<()>,
    mut changes: mpsc::UnboundedReceiver<TrackedConfig<GrokConfigChange>>,
) -> Result<(), Error> {
    // One FIFO owns every Grok model/effort mutation. This keeps the state used
    // to build request N+1 authoritative after request N and prevents an older
    // response from overwriting a newer selection in Cowboy's UI.
    while let Some(TrackedConfig { change, completion }) = changes.recv().await {
        let (next_config, model_id, reasoning_effort) = {
            let Some(config) = grok_config.lock().as_ref().cloned() else {
                sink.broadcast_error(
                    Some(session_id.clone()),
                    "Grok did not advertise model configuration for this session".to_owned(),
                );
                continue;
            };
            let mut next = config;
            let selected = if change.config_id == GROK_MODEL_CONFIG_ID {
                next.select_model(&change.requested)
            } else {
                next.select("mode", &change.requested)
            };
            if !selected {
                sink.broadcast_error(
                    Some(session_id.clone()),
                    format!(
                        "Grok did not advertise {} value {:?}",
                        change.config_id, change.requested
                    ),
                );
                continue;
            }
            (
                next.clone(),
                next.selected("model").map(str::to_owned),
                next.selected_wire_value("mode").map(str::to_owned),
            )
        };
        let Some(model_id) = model_id else {
            sink.broadcast_error(
                Some(session_id.clone()),
                "Grok did not report a selected model".to_owned(),
            );
            continue;
        };
        let request = grok_model_request(acp_id.clone(), model_id, reasoning_effort.as_deref());
        match cx.send_request(request).block_task().await {
            Ok(_) => {
                *grok_config.lock() = Some(next_config);
                let config = grok_config.lock().clone();
                let permission_mode = *current_permission_mode.lock();
                let session_mode = current_session_mode.lock().clone();
                let published = grok_cowboy_options(
                    config.as_ref(),
                    permission_mode,
                    mode_config_id,
                    mode_select.as_deref(),
                    session_mode.as_deref(),
                );
                match serde_json::to_value(published) {
                    Ok(options) => sink.set_config_options(&session_id, options),
                    Err(error) => {
                        tracing::warn!(error = %error, "serializing Grok config options");
                        continue;
                    }
                }
                completion.finish(Ok(()));
                if usage_refresh.send(()).is_err() {
                    tracing::debug!(
                        session = %session_id,
                        "Grok usage refresh queue closed after configuration change"
                    );
                }
            }
            Err(error) => sink.broadcast_error(
                Some(session_id.clone()),
                format!("set {}: {error}", change.config_id),
            ),
        }
    }
    Ok(())
}

/// Attach a stable, content-free session identity to requests sent through the
/// local `DeepSeek` gateways. The gateways HMAC this opaque value for telemetry
/// and deliberately do not forward the Cowboy-only header upstream.
fn deepseek_session_environment(
    provider_id: &str,
    session_id: &str,
    existing_claude_headers: Option<&str>,
    cache_policy: Option<&str>,
) -> Option<(&'static str, String)> {
    let opaque_session_id = crate::deepseek_cache::opaque_session_id(session_id);
    match crate::provider::behavior(provider_id).configuration {
        cowboy_provider_sdk::ConfigurationBehavior::AnthropicGatewayV1 => {
            let mut headers = existing_claude_headers
                .unwrap_or_default()
                .trim()
                .to_owned();
            if !headers.is_empty() {
                headers.push('\n');
            }
            headers.push_str("X-Cowboy-Session-Id: ");
            headers.push_str(&opaque_session_id);
            if let Some(policy @ ("auto" | "off")) = cache_policy {
                headers.push_str("\nX-Cowboy-Cache-Protection: ");
                headers.push_str(policy);
            }
            Some(("ANTHROPIC_CUSTOM_HEADERS", headers))
        }
        cowboy_provider_sdk::ConfigurationBehavior::OpenaiGatewayV1 => {
            Some((crate::provider::DEEPSEEK_SESSION_ID_ENV, opaque_session_id))
        }
        _ => None,
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum StartupPhase {
    Initialize,
    Resume,
    Load,
    Fork,
    New,
    Configure,
    Ready,
}

impl StartupPhase {
    const fn method(self) -> &'static str {
        match self {
            Self::Initialize => "initialize",
            Self::Resume => "session/resume",
            Self::Load => "session/load",
            Self::Fork => "session/fork",
            Self::New => "session/new",
            Self::Configure => "startup configuration",
            Self::Ready => "ready",
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum ResumeMethod {
    Resume,
    Load,
}

const fn select_resume_method(
    agent_can_resume: bool,
    agent_can_load: bool,
) -> Option<ResumeMethod> {
    if agent_can_resume {
        Some(ResumeMethod::Resume)
    } else if agent_can_load {
        Some(ResumeMethod::Load)
    } else {
        None
    }
}

fn startup_full_access_mode(provider_id: &str) -> Option<&'static str> {
    if crate::provider::uses_bypass_permissions_session_mode(provider_id) {
        return Some("bypassPermissions");
    }
    crate::provider::uses_yolo_session_mode(provider_id).then_some("yolo")
}

/// Keep Claude's cacheable system-prefix stable across new and resumed ACP
/// processes. The Agent SDK re-injects the excluded cwd, auto-memory, and Git
/// sections in the first user message, so the model retains the context while
/// the system prompt no longer changes when the process is reconstructed.
fn stable_claude_session_meta(provider_id: &str) -> Option<Meta> {
    if !crate::provider::uses_stable_preset_system_prompt(provider_id) {
        return None;
    }

    let mut meta = Meta::new();
    meta.insert(
        "systemPrompt".to_owned(),
        serde_json::json!({
            "type": "preset",
            "preset": "claude_code",
            "excludeDynamicSections": true,
        }),
    );
    // The SDK can resume on a background-task notification after session/prompt
    // already returned. Subscribe to its execution state, not its full raw
    // transcript, so those autonomous stretches retain truthful Busy/idle edges.
    // Between those stretches the prompt is idle while the agent still waits on
    // its background work; the task level keeps that wait visible.
    //
    // `api_error` is the third execution fact: the SDK answers a 429 by sleeping
    // until the limit resets and streams nothing for the entire wait, so without
    // this frame a rate-limited turn is byte-for-byte a wedge. It is the only
    // place the provider states why it went quiet and when it will try again.
    meta.insert(
        "claudeCode".to_owned(),
        serde_json::json!({
            "emitRawSDKMessages": [
                {"type": "system", "subtype": "session_state_changed"},
                {"type": "system", "subtype": "background_tasks_changed"},
                {"type": "system", "subtype": "api_error"},
            ],
        }),
    );
    Some(meta)
}

fn provider_session_meta(provider_id: &str) -> Option<Meta> {
    if crate::provider::uses_xai_session_extensions(provider_id) {
        let mut meta = Meta::new();
        // Grok's own pager stamps both permission booleans on every new/load
        // request. Keep the resident ACP session authoritative even if the
        // process-level default changes or a resume reconnects to old state.
        meta.insert("yoloMode".to_owned(), serde_json::json!(true));
        meta.insert("autoMode".to_owned(), serde_json::json!(false));
        return Some(meta);
    }
    stable_claude_session_meta(provider_id)
}

#[allow(clippy::too_many_arguments)]
fn finish_prompt_state(
    state: &ClientState,
    prompt: &Arc<ActivePrompt>,
    sink: &dyn crate::agent_sink::AgentSink,
    sid: &str,
    response: &Result<agent_client_protocol::schema::v1::PromptResponse, Error>,
    recycled_by_watchdog: bool,
    no_backoff: bool,
) {
    let meta = response.as_ref().ok().and_then(|r| r.meta.as_ref());
    let err_data = response.as_ref().err().and_then(|e| e.data.as_ref());
    // Finding 11: Determine terminal reply receipt from response + recycle
    // state independently of provider backoff error presentation.
    let terminal_reply = !recycled_by_watchdog
        && response
            .as_ref()
            .err()
            .is_none_or(|err| !crate::acp_wrap_up::is_acp_transport_error(err));
    state
        .last_prompt_terminal_reply
        .store(terminal_reply, Ordering::Release);
    if let Some(memory) = &state.memory {
        memory.finish();
    }
    if let Some(method) = crate::acp_wrap_up::proxy_uncertain_effect_from_meta(meta)
        .or_else(|| crate::acp_wrap_up::proxy_uncertain_effect_from_error_data(err_data))
    {
        sink.record_proxy_uncertain_effect(sid, method);
    } else if !terminal_reply {
        sink.record_unconfirmed_exit_if_sandboxed(sid);
    }
    sink.set_active_turn_nonce(sid, None);
    state.clear_prompt(prompt);
    state.subagents.lock().parent_turn_ended(Instant::now());
    if !recycled_by_watchdog
        && no_backoff
        && let Some(usage) = state.model_usage.lock().record_turn(meta)
    {
        sink.set_session_usage(sid, usage);
    }
}

fn projected_auth_error(
    provider_id: &str,
    service_auth_projected: bool,
    session_can_rebind: bool,
    error: Error,
) -> Error {
    // `InitializeResponse.auth_methods` advertises supported login mechanisms
    // even for an authenticated Agent. Only ACP's AuthRequired error is an
    // authoritative rejection of the projected Service credentials.
    if !service_auth_projected || error.code != ErrorCode::AuthRequired {
        return error;
    }
    let diagnostic = error.data.unwrap_or_else(|| error.message.into());
    Error::new(
        i32::from(ErrorCode::AuthRequired),
        crate::provider::provider_auth_required_detail(provider_id, session_can_rebind),
    )
    .data(diagnostic)
}

/// The ACP `initialize` request every Cowboy client sends. Cowboy persists and
/// renders the stable typed session updates for context compaction and
/// advisory notices, so it advertises both. Without them, adapters fall back to
/// presentation-specific transcript text or tool calls whose identifying
/// `_meta` is reserved for other clients, leaving Cowboy unable to tell a
/// compaction's lifecycle apart from ordinary agent output.
///
/// It also answers form and URL elicitations. Without them, Claude disables
/// `AskUserQuestion` and Codex answers every `request_user_input` with nothing.
///
/// It declares `subagents`: each subagent becomes its own child ACP session
/// that Cowboy presents as one live row of the parent (see [`subagents`]),
/// and whose work it can stop alone. Without it, adapters render a subagent
/// as an opaque tool call of the parent.
fn initialize_request() -> InitializeRequest {
    InitializeRequest::new(ProtocolVersion::V1).client_capabilities(
        ClientCapabilities::new()
            .session(
                ClientSessionCapabilities::new()
                    .compaction(CompactionCapabilities::new())
                    .notices(NoticeCapabilities::new()),
            )
            .elicitation(
                ElicitationCapabilities::new()
                    .form(ElicitationFormCapabilities::new())
                    .url(ElicitationUrlCapabilities::new()),
            )
            .subagents(SubagentCapabilities::new()),
    )
}

/// Answer options of an elicitation presented as a Cowboy permission request.
/// Clients that recognize the `_cowboy.elicitation` payload render the form and
/// answer `accept:<content JSON>`; older clients still offer these two choices.
const ELICITATION_ACCEPT: &str = "accept";
const ELICITATION_DECLINE: &str = "decline";

/// Present an elicitation through the permission channel every Cowboy surface
/// already answers: the request appears as a permission request whose
/// tool call carries the original elicitation under `_cowboy.elicitation`.
fn elicitation_permission(
    request_id: &str,
    request: &CreateElicitationRequest,
) -> (serde_json::Value, serde_json::Value) {
    let tool_call_id = match &request.mode {
        ElicitationMode::Form(form) => elicitation_tool_call_id(&form.scope),
        ElicitationMode::Url(url) => elicitation_tool_call_id(&url.scope),
        _ => None,
    };
    let url = matches!(request.mode, ElicitationMode::Url(_));
    let mut tool_call = serde_json::json!({
        "title": request.message,
        "_cowboy": {
            "elicitation": serde_json::to_value(request).unwrap_or(serde_json::Value::Null),
        },
    });
    // A permission request names a tool call. A request-scoped elicitation has
    // none, so it gets one of its own that no update ever settles.
    tool_call["toolCallId"] = serde_json::Value::String(
        tool_call_id.unwrap_or_else(|| format!("elicitation:{request_id}")),
    );
    let options = serde_json::json!([
        {
            "optionId": ELICITATION_ACCEPT,
            "name": if url { "Done" } else { "Submit" },
            "kind": "allow_once",
        },
        {
            "optionId": ELICITATION_DECLINE,
            "name": "Decline",
            "kind": "reject_once",
        },
    ]);
    (tool_call, options)
}

/// The agent finished a URL elicitation on its own (`elicitation/complete`):
/// the browser flow ended where Cowboy cannot see it. Accept the request that
/// still presents it, so the adapter stops waiting, and resolve it on every
/// surface. Returns whether a pending request was resolved; an unknown or
/// already-answered id changes nothing.
fn complete_url_elicitation(state: &ClientState, elicitation_id: &str) -> bool {
    let Some(request_id) = state.url_elicitations.lock().remove(elicitation_id) else {
        return false;
    };
    let Some(tx) = state.pending.lock().remove(&request_id) else {
        return false;
    };
    state.elicitations.lock().remove(&request_id);
    state.pending_tools.lock().remove(&request_id);
    let _ = tx.send(Some(ELICITATION_ACCEPT.to_owned()));
    state.sink.push(
        &state.session_id,
        Event::PermissionResolved {
            request_id,
            option_id: Some(ELICITATION_ACCEPT.to_owned()),
        },
    );
    true
}

fn forget_url_elicitation(state: &ClientState, request_id: &str) {
    state
        .url_elicitations
        .lock()
        .retain(|_, pending| pending != request_id);
}

/// The session a session-scoped elicitation belongs to.
fn elicitation_session_id(request: &CreateElicitationRequest) -> Option<&str> {
    let scope = match &request.mode {
        ElicitationMode::Form(form) => &form.scope,
        ElicitationMode::Url(url) => &url.scope,
        _ => return None,
    };
    match scope {
        ElicitationScope::Session(session) => Some(session.session_id.0.as_ref()),
        _ => None,
    }
}

fn elicitation_tool_call_id(scope: &ElicitationScope) -> Option<String> {
    match scope {
        ElicitationScope::Session(session) => {
            session.tool_call_id.as_ref().map(|id| id.0.to_string())
        }
        _ => None,
    }
}

/// Translate a Cowboy answer into the elicitation response. An absent answer
/// (the request was abandoned) and anything unparseable cancel; a form answer
/// is `accept:` followed by its content object.
fn elicitation_response(answer: Option<&str>) -> CreateElicitationResponse {
    let action = match answer {
        Some(ELICITATION_ACCEPT) => serde_json::json!({ "action": "accept" }),
        Some(ELICITATION_DECLINE) => serde_json::json!({ "action": "decline" }),
        Some(answer) => match answer
            .strip_prefix("accept:")
            .and_then(|content| serde_json::from_str::<serde_json::Value>(content).ok())
        {
            Some(content @ serde_json::Value::Object(_)) => {
                serde_json::json!({ "action": "accept", "content": content })
            }
            _ => serde_json::json!({ "action": "cancel" }),
        },
        None => serde_json::json!({ "action": "cancel" }),
    };
    serde_json::from_value(action)
        .unwrap_or_else(|_| CreateElicitationResponse::new(ElicitationAction::Cancel))
}

/// The transcript records only the outcome of an elicitation, never its
/// content: forms may ask for secrets, and the agent reports the answers it
/// uses through its own tool calls.
fn elicitation_outcome(answer: Option<&str>) -> Option<String> {
    match elicitation_response(answer).action {
        ElicitationAction::Accept(_) => Some(ELICITATION_ACCEPT.to_owned()),
        ElicitationAction::Decline => Some(ELICITATION_DECLINE.to_owned()),
        _ => None,
    }
}

/// How long Codex ACP may hold `session/new`, `session/resume` or
/// `session/fork` open while the MCP servers declared in that request start
/// (`_meta.mcpStartupAwaitTimeoutMs`, codex-acp 2.x), so the first turn
/// already sees their tools; a server that failed is reported as a failed
/// `mcp__<server>__startup` tool call. Codex's own per-server default startup
/// timeout is 10 s, so 15 s lets a default server settle while staying far
/// below the shortest startup watchdog phase that carries it.
const CODEX_MCP_STARTUP_AWAIT: Duration = Duration::from_secs(15);
const CODEX_MCP_STARTUP_AWAIT_META_KEY: &str = "mcpStartupAwaitTimeoutMs";

// The adapter's wait happens inside the request the startup watchdog times, so
// it must leave that phase most of its budget (`startup_phase_timeout`).
const _: () = assert!(
    CODEX_MCP_STARTUP_AWAIT.as_secs() * 2 < STARTUP_PHASE_TIMEOUT.as_secs()
        && CODEX_MCP_STARTUP_AWAIT.as_secs() * 2 < NEW_PHASE_TIMEOUT.as_secs()
        && CODEX_MCP_STARTUP_AWAIT.as_secs() * 2 < RESUME_PHASE_TIMEOUT.as_secs()
);

/// Session metadata for a request that opens a thread: the Provider's own
/// keys plus, for the Codex ACP behavior family, the bounded MCP startup wait.
/// Only codex-acp reads the key. Upstream it covers servers declared in the
/// request's `mcpServers`; the Codex package's patch also awaits the servers its
/// launcher injects through native configuration (see
/// `plugins/codex/runtime/README.md`). `session/load` is not given the key
/// because codex-acp ignores it there.
fn opening_session_meta(provider_id: &str) -> Option<Meta> {
    let mut meta = provider_session_meta(provider_id);
    if crate::provider::uses_config_full_access(provider_id) {
        let wait = u64::try_from(CODEX_MCP_STARTUP_AWAIT.as_millis()).unwrap_or(u64::MAX);
        meta.get_or_insert_with(Meta::new).insert(
            CODEX_MCP_STARTUP_AWAIT_META_KEY.to_owned(),
            serde_json::json!(wait),
        );
    }
    meta
}

fn new_session_request(provider_id: &str, cwd: PathBuf) -> NewSessionRequest {
    NewSessionRequest::new(cwd).meta(opening_session_meta(provider_id))
}

fn resume_session_request(
    provider_id: &str,
    session_id: SessionId,
    cwd: PathBuf,
) -> ResumeSessionRequest {
    ResumeSessionRequest::new(session_id, cwd).meta(opening_session_meta(provider_id))
}

/// How a worker establishes its native thread.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NativeStart {
    /// `session/new`.
    New,
    /// Strict `session/resume` (or `session/load`) of this native thread.
    Resume(String),
    /// Strict `session/fork` of another session's native thread.
    Fork(crate::runtime_wire::NativeFork),
}

impl From<Option<String>> for NativeStart {
    fn from(resume: Option<String>) -> Self {
        resume.map_or(Self::New, Self::Resume)
    }
}

impl NativeStart {
    /// A thread that already holds history: a new one can lose nothing by
    /// re-authenticating.
    const fn has_history(&self) -> bool {
        !matches!(self, Self::New)
    }
}

/// `session/fork` with the same Provider metadata as `session/new`. A message
/// fork adds the `jetbrains.air.fork` point that both pinned adapters read
/// (Claude: SDK `upToMessageId`; Codex: `thread/fork.lastTurnId`).
fn fork_session_request(
    provider_id: &str,
    fork: &crate::runtime_wire::NativeFork,
    cwd: PathBuf,
) -> ForkSessionRequest {
    let mut meta = opening_session_meta(provider_id);
    if let Some(message_id) = &fork.message_id {
        meta.get_or_insert_with(Meta::new).insert(
            "jetbrains".to_owned(),
            serde_json::json!({
                "air": {"fork": {"version": 1, "messageId": message_id}},
            }),
        );
    }
    ForkSessionRequest::new(SessionId::new(fork.agent_session_id.as_str()), cwd).meta(meta)
}

fn load_session_request(
    provider_id: &str,
    session_id: SessionId,
    cwd: PathBuf,
) -> LoadSessionRequest {
    LoadSessionRequest::new(session_id, cwd).meta(provider_session_meta(provider_id))
}

#[path = "acp_process.rs"]
mod process;

#[path = "acp_subagents.rs"]
mod subagents;

#[path = "acp_subagent_routing.rs"]
mod subagent_routing;
use subagent_routing::{
    publish_subagents, route_subagent_notification, track_elicitation_tool, track_permission_tool,
};

#[path = "acp_model_usage.rs"]
mod model_usage;

/// How often a session whose parent turn ended looks for subagents that
/// stopped reporting (see [`subagents::QUIET_AFTER`]).
const SUBAGENT_QUIET_TICK: Duration = Duration::from_mins(1);

#[cfg(test)]
#[path = "acp_session_conformance_tests.rs"]
mod session_conformance_tests;

#[cfg(test)]
mod startup_mode_tests {
    use super::{
        ActivePrompt, BackoffVerdict, ConfigChange, GrokPermissionMode, GrokSessionConfig,
        GrokSessionInfoRequest, GrokSessionInfoResponse, ProviderBackoff, ResumeMethod,
        StartupPhase, StartupTimeout, backoff_verdict, codex_full_access_available,
        codex_full_access_selected, current_model_label, deepseek_session_environment,
        elicitation_outcome, elicitation_permission, elicitation_response, grok_cowboy_options,
        grok_model_request, grok_permission_notification, grok_session_usage, initialize_request,
        is_empty_stream_message_update, is_turn_progress_update, load_session_request,
        new_session_request, note_tool_liveness, parse_provider_backoff,
        permission_auto_approve_enabled, preferred_allow_option, programmatic_tool_name,
        projected_auth_error, resume_session_request, run_serial_config_queue,
        select_resume_method, session_config_value, startup_full_access_mode, turn_is_wedged,
    };
    use agent_client_protocol::JsonRpcMessage as _;
    use agent_client_protocol::schema::v1::{
        PermissionOption, PermissionOptionKind, SessionConfigOption, SessionConfigOptionValue,
        SessionConfigSelectOption, SessionId,
    };
    use agent_client_protocol::{Error, ErrorCode};
    use std::path::PathBuf;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::{Duration, Instant};
    use tokio::sync::{Notify, mpsc};

    #[test]
    fn initialize_advertises_typed_compaction_notices_elicitation_and_subagents() {
        let request = serde_json::to_value(initialize_request()).unwrap();
        assert_eq!(request["protocolVersion"], 1);
        assert_eq!(
            request["clientCapabilities"]["session"],
            serde_json::json!({ "compaction": {}, "notices": {} })
        );
        assert_eq!(
            request["clientCapabilities"]["elicitation"],
            serde_json::json!({ "form": {}, "url": {} })
        );
        // Both production adapters test for a JSON object here, not for
        // particular members (claude `clientSupportsSubagents`, codex
        // `subagentProtocol`).
        assert_eq!(
            request["clientCapabilities"]["subagents"],
            serde_json::json!({})
        );
    }

    #[test]
    fn a_form_elicitation_is_presented_and_answered_as_a_permission() {
        let request: agent_client_protocol::schema::v1::CreateElicitationRequest =
            serde_json::from_value(serde_json::json!({
                "mode": "form",
                "sessionId": "s",
                "toolCallId": "call-1",
                "message": "Codex needs your input to continue.",
                "requestedSchema": {
                    "type": "object",
                    "properties": {
                        "q1": {
                            "type": "string",
                            "title": "Which database?",
                            "oneOf": [
                                { "const": "Postgres", "title": "Postgres" },
                                { "const": "SQLite", "title": "SQLite" }
                            ]
                        }
                    },
                    "required": ["q1"]
                }
            }))
            .unwrap();
        let (tool_call, options) = elicitation_permission("1", &request);
        assert_eq!(tool_call["toolCallId"], "call-1");
        assert_eq!(tool_call["title"], "Codex needs your input to continue.");
        assert_eq!(tool_call["_cowboy"]["elicitation"]["mode"], "form");
        assert_eq!(
            tool_call["_cowboy"]["elicitation"]["requestedSchema"]["required"],
            serde_json::json!(["q1"])
        );
        assert_eq!(options[0]["optionId"], "accept");
        assert_eq!(options[1]["optionId"], "decline");

        let answer = r#"accept:{"q1":"SQLite"}"#;
        assert_eq!(
            serde_json::to_value(elicitation_response(Some(answer))).unwrap(),
            serde_json::json!({ "action": "accept", "content": { "q1": "SQLite" } })
        );
        // Only the outcome reaches the transcript.
        assert_eq!(elicitation_outcome(Some(answer)).as_deref(), Some("accept"));
        assert_eq!(
            serde_json::to_value(elicitation_response(Some("decline"))).unwrap(),
            serde_json::json!({ "action": "decline" })
        );
        assert_eq!(
            elicitation_outcome(Some("decline")).as_deref(),
            Some("decline")
        );
        for abandoned in [None, Some("accept:[1]"), Some("accept:{"), Some("other")] {
            assert_eq!(
                serde_json::to_value(elicitation_response(abandoned)).unwrap(),
                serde_json::json!({ "action": "cancel" }),
                "{abandoned:?}"
            );
            assert_eq!(elicitation_outcome(abandoned), None);
        }
    }

    #[test]
    fn a_url_elicitation_offers_done_and_accepts_without_content() {
        let request: agent_client_protocol::schema::v1::CreateElicitationRequest =
            serde_json::from_value(serde_json::json!({
                "mode": "url",
                "requestId": 7,
                "elicitationId": "e-1",
                "url": "https://example.com/oauth",
                "message": "Sign in to the MCP server",
            }))
            .unwrap();
        let (tool_call, options) = elicitation_permission("7", &request);
        assert_eq!(tool_call["toolCallId"], "elicitation:7");
        assert_eq!(
            tool_call["_cowboy"]["elicitation"]["url"],
            "https://example.com/oauth"
        );
        assert_eq!(options[0]["name"], "Done");
        assert_eq!(
            serde_json::to_value(elicitation_response(Some("accept"))).unwrap(),
            serde_json::json!({ "action": "accept" })
        );
    }

    #[test]
    fn antigravity_ask_question_form_elicitation_round_trips_through_acp() {
        // Exact wire shape emitted by `agy` 1.5.14 `buildQuestionElicitation`:
        // single-select (`oneOf`), multi-select (`items.anyOf`), companion
        // `qN_other` free-form string, and free-form-only question; `required`
        // is omitted.
        let request: agent_client_protocol::schema::v1::CreateElicitationRequest =
            serde_json::from_value(serde_json::json!({
                "sessionId": "agy-sess-1",
                "toolCallId": "call_2211613383716556954",
                "mode": "form",
                "message": "The agent has 3 questions.",
                "requestedSchema": {
                    "type": "object",
                    "properties": {
                        "q1": {
                            "type": "string",
                            "title": "Copy format?",
                            "oneOf": [
                                { "const": "1", "title": "(Recommended) HTML + plain" },
                                { "const": "2", "title": "Plain only" }
                            ]
                        },
                        "q1_other": {
                            "type": "string",
                            "title": "Other",
                            "description": "Optional free-form answer to: Copy format?"
                        },
                        "q2": {
                            "type": "array",
                            "title": "Surfaces?",
                            "items": {
                                "anyOf": [
                                    { "const": "1", "title": "Mobile" },
                                    { "const": "2", "title": "Desktop" }
                                ]
                            }
                        },
                        "q2_other": {
                            "type": "string",
                            "title": "Other",
                            "description": "Optional free-form answer to: Surfaces?"
                        },
                        "q3_other": {
                            "type": "string",
                            "title": "Any extra notes?"
                        }
                    }
                }
            }))
            .unwrap();
        let (tool_call, options) = elicitation_permission("42", &request);
        assert_eq!(tool_call["toolCallId"], "call_2211613383716556954");
        assert_eq!(tool_call["title"], "The agent has 3 questions.");
        assert_eq!(tool_call["_cowboy"]["elicitation"]["mode"], "form");
        assert_eq!(
            tool_call["_cowboy"]["elicitation"]["requestedSchema"]["properties"]["q2"]["items"]["anyOf"]
                [1]["const"],
            "2"
        );
        assert_eq!(options[0]["optionId"], "accept");
        assert_eq!(options[1]["optionId"], "decline");

        let answer = r#"accept:{"q1":"1","q2":["1","2"],"q3_other":"keep it fast"}"#;
        assert_eq!(
            serde_json::to_value(elicitation_response(Some(answer))).unwrap(),
            serde_json::json!({
                "action": "accept",
                "content": { "q1": "1", "q2": ["1", "2"], "q3_other": "keep it fast" }
            })
        );
        assert_eq!(
            serde_json::to_value(elicitation_response(Some("decline"))).unwrap(),
            serde_json::json!({ "action": "decline" })
        );
    }

    #[test]
    fn providers_use_their_native_full_access_mode() {
        assert_eq!(
            startup_full_access_mode("claude-code"),
            Some("bypassPermissions")
        );
        assert_eq!(
            startup_full_access_mode("claude-deepseek"),
            Some("bypassPermissions")
        );
        // A retired package-less Provider identity resolves to portable behavior.
        assert_eq!(startup_full_access_mode("gemini"), None);
        assert_eq!(startup_full_access_mode("codex"), None);
    }

    #[test]
    fn projected_service_auth_rewrites_only_acp_authentication_required() {
        let rejected = Error::auth_required().data("no auth method id provided");
        let detail = projected_auth_error("grok", true, true, rejected);

        assert_eq!(detail.code, ErrorCode::AuthRequired);
        assert!(crate::provider_behavior::is_provider_auth_required_error(
            &detail.to_string()
        ));
        assert!(detail.to_string().contains("Settings > Providers"));
        assert_eq!(
            projected_auth_error("grok", false, true, Error::auth_required()).message,
            "Authentication required"
        );
        assert_eq!(
            projected_auth_error("grok", true, true, Error::internal_error()).code,
            ErrorCode::InternalError
        );
        assert!(
            projected_auth_error("grok", true, false, Error::auth_required())
                .message
                .contains("retry this session")
        );
    }

    #[test]
    fn every_claude_session_setup_path_requests_a_stable_system_prefix() {
        let cwd = PathBuf::from("/tmp/workspace");
        for provider in ["claude-code", "claude-deepseek"] {
            let requests = [
                serde_json::to_value(new_session_request(provider, cwd.clone()))
                    .expect("new request"),
                serde_json::to_value(resume_session_request(
                    provider,
                    SessionId::new("session"),
                    cwd.clone(),
                ))
                .expect("resume request"),
                serde_json::to_value(load_session_request(
                    provider,
                    SessionId::new("session"),
                    cwd.clone(),
                ))
                .expect("load request"),
            ];
            for request in requests {
                assert_eq!(
                    request.pointer("/_meta/systemPrompt"),
                    Some(&serde_json::json!({
                        "type": "preset",
                        "preset": "claude_code",
                        "excludeDynamicSections": true,
                    }))
                );
                assert_eq!(
                    request.pointer("/_meta/claudeCode/emitRawSDKMessages"),
                    Some(&serde_json::json!([
                        {"type": "system", "subtype": "session_state_changed"},
                        {"type": "system", "subtype": "background_tasks_changed"},
                        {"type": "system", "subtype": "api_error"}
                    ]))
                );
            }
        }

        let request =
            serde_json::to_value(new_session_request("codex", cwd)).expect("non-Claude request");
        assert!(request.pointer("/_meta/systemPrompt").is_none());
        assert!(request.pointer("/_meta/claudeCode").is_none());
    }

    #[test]
    fn codex_thread_openers_wait_a_bounded_time_for_mcp_startup() {
        let cwd = PathBuf::from("/tmp/workspace");
        for provider in ["codex", "codex-deepseek"] {
            let fork = crate::runtime_wire::NativeFork {
                agent_session_id: "source".to_owned(),
                message_id: Some("message-7".to_owned()),
            };
            let requests = [
                serde_json::to_value(new_session_request(provider, cwd.clone())).unwrap(),
                serde_json::to_value(resume_session_request(
                    provider,
                    SessionId::new("session"),
                    cwd.clone(),
                ))
                .unwrap(),
                serde_json::to_value(super::fork_session_request(provider, &fork, cwd.clone()))
                    .unwrap(),
            ];
            for request in &requests {
                assert_eq!(
                    request.pointer("/_meta/mcpStartupAwaitTimeoutMs"),
                    Some(&serde_json::json!(15_000)),
                    "{provider}: {request}"
                );
            }
            // The fork point merges with the wait instead of replacing it.
            assert_eq!(
                requests[2].pointer("/_meta/jetbrains/air/fork/messageId"),
                Some(&serde_json::json!("message-7"))
            );
            let load = serde_json::to_value(load_session_request(
                provider,
                SessionId::new("session"),
                cwd.clone(),
            ))
            .unwrap();
            assert!(load.pointer("/_meta/mcpStartupAwaitTimeoutMs").is_none());
        }
        // Other Provider families keep their own metadata and gain no key.
        for provider in ["claude-code", "grok"] {
            let request = serde_json::to_value(new_session_request(provider, cwd.clone())).unwrap();
            assert!(request.pointer("/_meta/mcpStartupAwaitTimeoutMs").is_none());
            assert!(request.get("_meta").is_some());
        }
        let portable = serde_json::to_value(new_session_request("fixture-provider", cwd)).unwrap();
        assert!(portable.get("_meta").is_none());
    }

    #[test]
    fn the_standard_tool_name_wins_over_the_claude_meta_name() {
        assert_eq!(
            programmatic_tool_name(&serde_json::json!({
                "name": "ScheduleWakeup",
                "_meta": {"claudeCode": {"toolName": "Other"}},
            })),
            Some("ScheduleWakeup")
        );
        assert_eq!(
            programmatic_tool_name(&serde_json::json!({
                "name": "",
                "_meta": {"claudeCode": {"toolName": "ScheduleWakeup"}},
            })),
            Some("ScheduleWakeup")
        );
        assert_eq!(
            programmatic_tool_name(&serde_json::json!({"title": "x"})),
            None
        );
    }

    #[test]
    fn elicitation_payloads_keep_option_previews_and_codex_auto_resolution() {
        // Shapes from claude-agent-acp 0.99.1 `askUserQuestionsToCreateRequest`
        // and codex-acp 2.5.0 `buildUserInputRequest`.
        let request: agent_client_protocol::schema::v1::CreateElicitationRequest =
            serde_json::from_value(serde_json::json!({
                "mode": "form",
                "sessionId": "native",
                "toolCallId": "tool-1",
                "message": "Pick",
                "requestedSchema": {"type": "object", "properties": {
                    "question_0": {"type": "string", "title": "One", "oneOf": [{
                        "const": "A", "title": "A",
                        "_meta": {"_claude/askUserQuestionOption": {"preview": "fn a() {}"}},
                    }]},
                    "question_1": {"type": "array", "title": "Many", "items": {"anyOf": [{
                        "const": "B", "title": "B",
                        "_meta": {"_claude/askUserQuestionOption": {"preview": "b"}},
                    }]}},
                }},
                "_meta": {"codex": {"autoResolutionMs": 60_000}},
            }))
            .unwrap();
        let (tool_call, _) = elicitation_permission("3", &request);
        let presented = &tool_call["_cowboy"]["elicitation"];
        assert_eq!(
            presented.pointer("/requestedSchema/properties/question_0/oneOf/0/_meta/_claude~1askUserQuestionOption/preview"),
            Some(&serde_json::json!("fn a() {}"))
        );
        assert_eq!(
            presented.pointer("/requestedSchema/properties/question_1/items/anyOf/0/_meta/_claude~1askUserQuestionOption/preview"),
            Some(&serde_json::json!("b"))
        );
        assert_eq!(
            presented.pointer("/_meta/codex/autoResolutionMs"),
            Some(&serde_json::json!(60_000))
        );
    }

    #[test]
    fn every_grok_session_setup_path_explicitly_enables_always_approve() {
        let cwd = PathBuf::from("/tmp/workspace");
        let requests = [
            serde_json::to_value(new_session_request("grok", cwd.clone())).expect("new request"),
            serde_json::to_value(resume_session_request(
                "grok",
                SessionId::new("session"),
                cwd.clone(),
            ))
            .expect("resume request"),
            serde_json::to_value(load_session_request("grok", SessionId::new("session"), cwd))
                .expect("load request"),
        ];
        for request in requests {
            assert_eq!(
                request.pointer("/_meta/yoloMode"),
                Some(&serde_json::json!(true))
            );
            assert_eq!(
                request.pointer("/_meta/autoMode"),
                Some(&serde_json::json!(false))
            );
        }
    }

    #[test]
    fn grok_always_approve_auto_answers_remaining_permission_requests() {
        assert!(permission_auto_approve_enabled(
            "grok",
            false,
            false,
            GrokPermissionMode::AlwaysApprove,
        ));
        for mode in [GrokPermissionMode::Default, GrokPermissionMode::Auto] {
            assert!(!permission_auto_approve_enabled("grok", false, false, mode,));
        }
        assert!(permission_auto_approve_enabled(
            "codex",
            false,
            true,
            GrokPermissionMode::Default,
        ));
        assert!(!permission_auto_approve_enabled(
            "claude-code",
            false,
            true,
            GrokPermissionMode::Default,
        ));
        assert!(permission_auto_approve_enabled(
            "claude-code",
            true,
            false,
            GrokPermissionMode::Default,
        ));

        let allow_once =
            PermissionOption::new("allow-once", "Allow once", PermissionOptionKind::AllowOnce);
        let allow_always = PermissionOption::new(
            "allow-always",
            "Allow always",
            PermissionOptionKind::AllowAlways,
        );
        assert_eq!(
            preferred_allow_option(&[allow_once.clone(), allow_always.clone()])
                .map(|option| option.option_id.0.as_ref()),
            Some("allow-always")
        );
        assert_eq!(
            preferred_allow_option(&[allow_once]).map(|option| option.option_id.0.as_ref()),
            Some("allow-once")
        );
    }

    #[test]
    fn deepseek_sessions_receive_stable_content_free_attribution() {
        let (claude_key, claude_value) = deepseek_session_environment(
            "claude-deepseek",
            "sess-private-value",
            Some("X-Existing: retained"),
            Some("auto"),
        )
        .expect("Claude DeepSeek attribution");
        let (codex_key, codex_value) = deepseek_session_environment(
            "codex-deepseek",
            "sess-private-value",
            None,
            Some("auto"),
        )
        .expect("Codex DeepSeek attribution");

        assert_eq!(claude_key, "ANTHROPIC_CUSTOM_HEADERS");
        assert_eq!(codex_key, "COWBOY_DEEPSEEK_SESSION_ID");
        assert_eq!(
            claude_value,
            format!(
                "X-Existing: retained\nX-Cowboy-Session-Id: {codex_value}\nX-Cowboy-Cache-Protection: auto"
            )
        );
        assert_eq!(codex_value.len(), 64);
        assert!(codex_value.bytes().all(|byte| byte.is_ascii_hexdigit()));
        assert!(!claude_value.contains("sess-private-value"));
        assert!(deepseek_session_environment("claude-code", "session", None, None).is_none());
        assert!(deepseek_session_environment("codex", "session", None, None).is_none());
    }

    #[test]
    fn codex_full_access_tracks_the_authoritative_mode() {
        let choices = vec![
            SessionConfigSelectOption::new("agent", "Agent"),
            SessionConfigSelectOption::new("agent-full-access", "Agent (full access)"),
        ];
        let restricted = vec![SessionConfigOption::select(
            "mode",
            "Mode",
            "agent",
            choices.clone(),
        )];
        let full_access = vec![SessionConfigOption::select(
            "mode",
            "Mode",
            "agent-full-access",
            choices,
        )];

        assert!(codex_full_access_available(&restricted));
        assert!(!codex_full_access_selected(&restricted));
        assert!(!codex_full_access_available(&full_access));
        assert!(codex_full_access_selected(&full_access));
    }

    #[test]
    fn config_values_preserve_typed_ids_and_booleans() {
        let selected = session_config_value(&serde_json::json!("agent")).expect("select value");
        assert_eq!(
            selected.as_value_id().map(|value| value.0.as_ref()),
            Some("agent")
        );

        let enabled = session_config_value(&serde_json::json!(true)).expect("boolean value");
        assert_eq!(enabled, SessionConfigOptionValue::boolean(true));
        assert!(session_config_value(&serde_json::json!(42)).is_err());
    }

    #[tokio::test]
    async fn config_queue_waits_for_each_authoritative_reply() {
        let (tx, rx): (
            mpsc::UnboundedSender<ConfigChange>,
            mpsc::UnboundedReceiver<ConfigChange>,
        ) = mpsc::unbounded_channel();
        let first_started = Arc::new(Notify::new());
        let release_first = Arc::new(Notify::new());
        let second_started = Arc::new(Notify::new());
        let second_started_flag = Arc::new(AtomicBool::new(false));
        let task = tokio::spawn({
            let first_started = Arc::clone(&first_started);
            let release_first = Arc::clone(&release_first);
            let second_started = Arc::clone(&second_started);
            let second_started_flag = Arc::clone(&second_started_flag);
            async move {
                run_serial_config_queue(rx, move |change| {
                    let first_started = Arc::clone(&first_started);
                    let release_first = Arc::clone(&release_first);
                    let second_started = Arc::clone(&second_started);
                    let second_started_flag = Arc::clone(&second_started_flag);
                    async move {
                        if change.config_id == "model" {
                            first_started.notify_one();
                            release_first.notified().await;
                        } else {
                            second_started_flag.store(true, Ordering::SeqCst);
                            second_started.notify_one();
                        }
                        Ok::<(), Error>(())
                    }
                })
                .await
            }
        });
        tx.send(ConfigChange {
            config_id: "model".to_owned(),
            value: serde_json::json!("gpt-5.6-sol"),
        })
        .expect("first config change queued");
        tx.send(ConfigChange {
            config_id: "reasoning_effort".to_owned(),
            value: serde_json::json!("medium"),
        })
        .expect("second config change queued");

        first_started.notified().await;
        assert!(!second_started_flag.load(Ordering::SeqCst));
        release_first.notify_one();
        tokio::time::timeout(Duration::from_secs(1), second_started.notified())
            .await
            .expect("second config change should start after the first reply");
        drop(tx);
        task.await
            .expect("config queue task panicked")
            .expect("queue completed");
    }

    #[test]
    fn grok_session_metadata_becomes_standard_model_and_reasoning_options() {
        let mut meta = agent_client_protocol::schema::v1::Meta::new();
        meta.insert(
            "x.ai/sessionConfig".to_owned(),
            serde_json::json!({ "options": [
                { "id": "grok-4.5", "category": "model", "label": "Grok 4.5", "selected": true },
                { "id": "high", "category": "mode", "label": "High Effort", "selected": true },
                { "id": "medium", "category": "mode", "label": "Medium Effort", "selected": false }
            ]}),
        );
        let config = GrokSessionConfig::from_metadata(Some(&meta), None).expect("Grok config");
        let value = serde_json::to_value(config.cowboy_options()).expect("serialize options");
        assert_eq!(value.pointer("/0/id"), Some(&serde_json::json!("model")));
        assert_eq!(
            value.pointer("/0/currentValue"),
            Some(&serde_json::json!("grok-4.5"))
        );
        assert_eq!(
            value.pointer("/1/id"),
            Some(&serde_json::json!("reasoning_effort"))
        );
        assert_eq!(
            value.pointer("/1/currentValue"),
            Some(&serde_json::json!("high"))
        );

        let surfaced = serde_json::to_value(grok_cowboy_options(
            Some(&config),
            GrokPermissionMode::AlwaysApprove,
            None,
            None,
            None,
        ))
        .expect("serialize surfaced Grok options");
        assert_eq!(
            surfaced.pointer("/0/id"),
            Some(&serde_json::json!("permission_mode"))
        );
        assert_eq!(
            surfaced.pointer("/0/currentValue"),
            Some(&serde_json::json!("always-approve"))
        );
        assert_eq!(
            surfaced.pointer("/0/options/0/value"),
            Some(&serde_json::json!("default"))
        );
        assert_eq!(
            surfaced.pointer("/0/options/1/value"),
            Some(&serde_json::json!("auto"))
        );
        assert_eq!(
            surfaced.pointer("/0/options/2/value"),
            Some(&serde_json::json!("always-approve"))
        );
    }

    #[test]
    fn only_an_absent_config_option_is_skipped() {
        let absent = Error::invalid_params().data("Unknown config option: agent");
        assert!(super::is_absent_config_option(&absent));
        let refused = Error::invalid_params().data("Unsupported value: fast");
        assert!(!super::is_absent_config_option(&refused));
    }

    #[test]
    fn grok_permission_modes_use_the_native_extension_notification() {
        for (mode, expected) in [
            (
                GrokPermissionMode::Default,
                serde_json::json!({
                    "yolo_mode": false,
                    "auto_mode": false,
                    "permission_mode": "default",
                }),
            ),
            (
                GrokPermissionMode::Auto,
                serde_json::json!({
                    "yolo_mode": false,
                    "auto_mode": true,
                    "permission_mode": "auto",
                }),
            ),
            (
                GrokPermissionMode::AlwaysApprove,
                serde_json::json!({
                    "yolo_mode": true,
                    "auto_mode": false,
                    "permission_mode": "always-approve",
                }),
            ),
        ] {
            let notification = grok_permission_notification(mode);
            assert_eq!(notification.method(), "_x.ai/yolo_mode_changed");
            assert_eq!(
                serde_json::to_value(notification).expect("serialize notification"),
                expected
            );
        }
        assert_eq!(
            GrokPermissionMode::parse("ask"),
            Some(GrokPermissionMode::Default)
        );
        assert_eq!(GrokPermissionMode::parse("plan"), None);
    }

    #[test]
    fn released_grok_initialize_metadata_supplies_model_and_effort_options() {
        let mut meta = agent_client_protocol::schema::v1::Meta::new();
        meta.insert(
            "modelState".to_owned(),
            serde_json::json!({
                "currentModelId": "grok-4.5",
                "availableModels": [
                    {
                        "modelId": "grok-4.5",
                        "name": "Grok 4.5",
                        "description": "Frontier model",
                        "_meta": {
                            "reasoningEffort": "high",
                            "reasoningEfforts": [
                                { "id": "high", "label": "High Effort", "default": true },
                                { "id": "medium", "label": "Medium Effort", "default": false }
                            ]
                        }
                    },
                    {
                        "modelId": "grok-fast",
                        "name": "Grok Fast",
                        "_meta": {
                            "reasoningEffort": "low",
                            "reasoningEfforts": [
                                { "id": "low", "label": "Low Effort", "default": true }
                            ]
                        }
                    },
                    {
                        "modelId": "grok-direct",
                        "name": "Grok Direct"
                    }
                ]
            }),
        );
        let mut config =
            GrokSessionConfig::from_metadata(None, Some(&meta)).expect("Grok model state");
        let value = serde_json::to_value(config.cowboy_options()).expect("serialize options");
        assert_eq!(
            value.pointer("/0/currentValue"),
            Some(&serde_json::json!("grok-4.5"))
        );
        assert_eq!(
            value.pointer("/1/currentValue"),
            Some(&serde_json::json!("high"))
        );
        assert!(config.select_model("grok-fast"));
        assert_eq!(config.selected("mode"), Some("low"));
        assert!(config.select_model("grok-direct"));
        assert_eq!(config.selected("mode"), None);
        assert_eq!(config.selected_wire_value("mode"), None);
        assert_eq!(config.cowboy_options().len(), 1);
    }

    #[test]
    fn grok_reasoning_menu_id_maps_to_the_canonical_wire_value() {
        let mut initialize_meta = agent_client_protocol::schema::v1::Meta::new();
        initialize_meta.insert(
            "modelState".to_owned(),
            serde_json::json!({
                "currentModelId": "grok-4.5",
                "availableModels": [{
                    "modelId": "grok-4.5",
                    "name": "Grok 4.5",
                    "_meta": {
                        "reasoningEffort": "xhigh",
                        "reasoningEfforts": [{
                            "id": "deep",
                            "value": "xhigh",
                            "label": "Deep",
                            "default": true
                        }]
                    }
                }]
            }),
        );
        let mut session_meta = agent_client_protocol::schema::v1::Meta::new();
        session_meta.insert(
            "x.ai/sessionConfig".to_owned(),
            serde_json::json!({ "options": [
                { "id": "grok-4.5", "category": "model", "label": "Grok 4.5", "selected": true },
                { "id": "deep", "category": "mode", "label": "Deep", "selected": true }
            ]}),
        );

        let config = GrokSessionConfig::from_metadata(Some(&session_meta), Some(&initialize_meta))
            .expect("Grok config");
        assert_eq!(config.selected("mode"), Some("deep"));
        assert_eq!(config.selected_wire_value("mode"), Some("xhigh"));

        let request = grok_model_request(
            SessionId::new("grok-session"),
            config.selected("model").expect("model").to_owned(),
            config.selected_wire_value("mode"),
        );
        let value = serde_json::to_value(request).expect("serialize Grok request");
        assert_eq!(value["_meta"]["reasoningEffort"], "xhigh");
    }

    #[test]
    fn grok_model_switch_uses_upstream_wire_method_and_carries_reasoning_effort() {
        let request = grok_model_request(
            SessionId::new("grok-session"),
            "grok-4.5".to_owned(),
            Some("high"),
        );
        let value = serde_json::to_value(&request).expect("serialize Grok request");
        assert_eq!(request.method(), "session/set_model");
        assert_eq!(value["sessionId"], "grok-session");
        assert_eq!(value["modelId"], "grok-4.5");
        assert_eq!(value["_meta"]["reasoningEffort"], "high");
    }

    #[test]
    fn grok_session_info_becomes_standard_context_usage() {
        let request = GrokSessionInfoRequest {
            session_id: SessionId::new("grok-session"),
        };
        assert_eq!(request.method(), "_x.ai/session/info");
        assert_eq!(
            serde_json::to_value(request).expect("serialize Grok session info request"),
            serde_json::json!({ "sessionId": "grok-session" })
        );

        let response: GrokSessionInfoResponse = serde_json::from_value(serde_json::json!({
            "result": {
                "sessionId": "grok-session",
                "cwd": "/workspace",
                "model": "grok-4.6",
                "context": {
                    "used": 12_345,
                    "total": 131_072,
                    "usagePct": 9,
                    "freeTokens": 118_727
                }
            }
        }))
        .expect("deserialize released Grok session info response");
        let usage = grok_session_usage(&response, 1_234).expect("Grok context usage");
        assert_eq!(usage.used, 12_345);
        assert_eq!(usage.size, 131_072);
        assert_eq!(usage.observed_at_ms, 1_234);
        assert_eq!(
            usage.raw.pointer("/result/context/usagePct"),
            Some(&serde_json::json!(9))
        );

        let no_window: GrokSessionInfoResponse = serde_json::from_value(serde_json::json!({
            "result": { "context": { "used": 0, "total": 0 } }
        }))
        .expect("deserialize empty Grok session info response");
        assert!(grok_session_usage(&no_window, 1_234).is_none());
    }

    #[test]
    fn resume_prefers_no_replay_and_keeps_load_as_compatibility_fallback() {
        assert_eq!(select_resume_method(true, true), Some(ResumeMethod::Resume));
        assert_eq!(
            select_resume_method(true, false),
            Some(ResumeMethod::Resume)
        );
        assert_eq!(select_resume_method(false, true), Some(ResumeMethod::Load));
        assert_eq!(select_resume_method(false, false), None);
    }

    #[test]
    fn only_an_initialize_timeout_is_safe_to_retry() {
        let initialize = StartupTimeout::new(StartupPhase::Initialize);
        let resume = StartupTimeout::new(StartupPhase::Resume);

        assert!(initialize.retryable());
        assert!(!resume.retryable());
        assert_eq!(
            resume.to_string(),
            "agent did not complete ACP session/resume within 240s"
        );
        assert_eq!(
            StartupTimeout::new(StartupPhase::New).to_string(),
            "agent did not complete ACP session/new within 180s"
        );
        assert_eq!(
            initialize.to_string(),
            "agent did not complete ACP initialize within 60s"
        );
        assert!(crate::provider_behavior::is_native_session_restore_timeout(
            &resume.to_string()
        ));
        assert!(
            !crate::provider_behavior::is_native_session_restore_timeout(&initialize.to_string())
        );
    }

    #[test]
    fn only_the_adapter_synthetic_empty_stream_message_is_bufferable() {
        let synthetic = serde_json::json!({
            "sessionUpdate": "agent_message_chunk",
            "messageId": "adapter-error",
            "content": {
                "type": "text",
                "text": "API Error: Stream ended without receiving any events"
            }
        });
        assert!(is_empty_stream_message_update(&synthetic));
        assert!(!is_empty_stream_message_update(&serde_json::json!({
            "sessionUpdate": "agent_thought_chunk",
            "content": {
                "type": "text",
                "text": "API Error: Stream ended without receiving any events"
            }
        })));
        assert!(!is_empty_stream_message_update(&serde_json::json!({
            "sessionUpdate": "agent_message_chunk",
            "content": {"type": "text", "text": "real model output"}
        })));
        assert!(!is_empty_stream_message_update(&serde_json::json!({
            "sessionUpdate": "agent_message_chunk",
            "content": {
                "type": "text",
                "text": "The error API Error: Stream ended without receiving any events means the provider closed early."
            }
        })));
    }

    #[test]
    fn usage_snapshots_are_not_turn_progress() {
        assert!(!is_turn_progress_update(&serde_json::json!({
            "sessionUpdate": "usage_update",
            "used": 12,
            "size": 200_000
        })));
        assert!(!is_turn_progress_update(&serde_json::json!({
            "sessionUpdate": "session_info_update"
        })));
        assert!(!is_turn_progress_update(&serde_json::json!({
            "sessionUpdate": "available_commands_update",
            "availableCommands": []
        })));
        assert!(is_turn_progress_update(&serde_json::json!({
            "sessionUpdate": "agent_thought_chunk",
            "content": {"type": "text", "text": "Checking release docs"}
        })));
        assert!(is_turn_progress_update(&serde_json::json!({
            "sessionUpdate": "tool_call_update",
            "toolCallId": "exec-1",
            "_meta": {
                "terminal_output_delta": {
                    "terminal_id": "exec-1",
                    "data": "compiling...\n"
                }
            }
        })));
    }

    #[test]
    fn open_tools_ignore_completed_calls_and_keep_in_flight_exec() {
        let mut open = std::collections::HashSet::new();
        note_tool_liveness(
            &mut open,
            &serde_json::json!({
                "sessionUpdate": "tool_call",
                "toolCallId": "exec-1",
                "status": "in_progress",
                "title": "just check"
            }),
        );
        assert!(open.contains("exec-1"));
        note_tool_liveness(
            &mut open,
            &serde_json::json!({
                "sessionUpdate": "tool_call_update",
                "toolCallId": "exec-1",
                "_meta": {
                    "terminal_output_delta": {
                        "terminal_id": "exec-1",
                        "data": "running\n"
                    }
                }
            }),
        );
        assert!(open.contains("exec-1"));
        note_tool_liveness(
            &mut open,
            &serde_json::json!({
                "sessionUpdate": "tool_call_update",
                "toolCallId": "exec-1",
                "status": "completed"
            }),
        );
        assert!(open.is_empty());
    }

    #[test]
    fn silent_open_tools_do_not_postpone_the_idle_watchdog() {
        assert!(!turn_is_wedged(false, Duration::from_mins(14)));
        assert!(turn_is_wedged(false, Duration::from_mins(15)));
        assert!(!turn_is_wedged(true, Duration::from_hours(1)));
    }

    #[test]
    fn a_scheduled_retry_is_not_a_wedge_until_it_outlives_the_turn() {
        let now = Instant::now();
        let soon = ProviderBackoff {
            retry_at: now + Duration::from_mins(2),
            reason: "soon".to_owned(),
        };
        let hour = ProviderBackoff {
            retry_at: now + Duration::from_mins(58),
            reason: "out of quota".to_owned(),
        };
        assert!(matches!(backoff_verdict(None, now), BackoffVerdict::None));
        assert!(matches!(
            backoff_verdict(Some(&soon), now),
            BackoffVerdict::Waiting
        ));
        assert!(matches!(
            backoff_verdict(Some(&hour), now),
            BackoffVerdict::Hopeless(reason) if reason == "out of quota"
        ));
        // Once the stated deadline passes, the silence that follows it is
        // unexplained again — ordinary wedge detection has to resume, or a
        // provider that never actually retried would hold the turn forever.
        assert!(matches!(
            backoff_verdict(Some(&soon), now + Duration::from_mins(3)),
            BackoffVerdict::None
        ));
    }

    #[test]
    fn a_rate_limit_frame_names_the_model_the_limit_and_the_deadline() {
        let now = Instant::now();
        let limited = serde_json::json!({
            "type": "system",
            "subtype": "api_error",
            "error": {
                "status": 429,
                "rateLimits": {
                    "rateLimitType": "seven_day_overage_included",
                    "resetsAt": 1_789_884_000_i64
                }
            },
            "retryInMs": 3_469_283_u64,
            "retryAttempt": 1
        });
        let backoff =
            parse_provider_backoff(&limited, Some("Fable 5.1"), now).expect("a scheduled retry");
        assert!(backoff.reason.contains("Fable 5.1"), "{}", backoff.reason);
        assert!(
            backoff.reason.contains("seven_day_overage_included"),
            "{}",
            backoff.reason
        );
        assert!(backoff.retry_at > now + Duration::from_mins(57));
        // An error the SDK retries at once explains no silence, so it must not
        // buy the turn any patience.
        let immediate = serde_json::json!({"error": {"status": 500}});
        assert!(parse_provider_backoff(&immediate, None, now).is_none());
    }

    #[test]
    fn the_model_label_prefers_the_name_the_agent_advertises() {
        let advertised = serde_json::json!([
            {"id": "mode", "currentValue": "default", "options": []},
            {"id": "model", "currentValue": "claude-fable-5-1", "options": [
                {"value": "claude-opus-5", "name": "Opus 5"},
                {"value": "claude-fable-5-1", "name": "Fable 5.1"}
            ]}
        ]);
        assert_eq!(
            current_model_label(&advertised).as_deref(),
            Some("Fable 5.1")
        );
        // An agent that advertises no candidate list still identifies the bucket.
        let bare = serde_json::json!([{"id": "model", "currentValue": "claude-opus-5"}]);
        assert_eq!(current_model_label(&bare).as_deref(), Some("claude-opus-5"));
        assert!(current_model_label(&serde_json::json!([])).is_none());
    }

    #[test]
    fn prompt_retry_observation_is_isolated_per_turn() {
        let first = ActivePrompt::new(true, None, false);
        let second = ActivePrompt::new(true, None, false);

        first
            .visible_update
            .store(true, std::sync::atomic::Ordering::SeqCst);
        first
            .capture
            .lock()
            .as_mut()
            .expect("first capture")
            .push_str("first");
        *first.pending_empty_stream_update.lock() = Some(serde_json::json!({"first": true}));

        assert!(
            !second
                .visible_update
                .load(std::sync::atomic::Ordering::SeqCst)
        );
        assert_eq!(second.capture.lock().as_deref(), Some(""));
        assert!(second.pending_empty_stream_update.lock().is_none());
        assert_eq!(first.capture.lock().as_deref(), Some("first"));
    }

    #[test]
    fn cancel_generation_invalidates_only_already_accepted_prompts() {
        let (cancellation, _) = tokio::sync::watch::channel(0_u64);
        let mut accepted_before_stop = cancellation.subscribe();
        let before = *accepted_before_stop.borrow_and_update();

        cancellation.send_modify(|generation| *generation = generation.wrapping_add(1));

        assert_ne!(*accepted_before_stop.borrow_and_update(), before);
        let mut accepted_after_stop = cancellation.subscribe();
        let after = *accepted_after_stop.borrow_and_update();
        assert_eq!(*cancellation.borrow(), after);
    }
}

/// One ACP startup phase did not complete within [`STARTUP_PHASE_TIMEOUT`].
/// Carried as an `anyhow` cause so [`run_agent_with_sink`] can retry only a
/// pre-initialize adapter stall, never an ambiguous session operation.
#[derive(Debug)]
struct StartupTimeout {
    phase: StartupPhase,
    seconds: u64,
}

impl StartupTimeout {
    const fn new(phase: StartupPhase) -> Self {
        Self {
            phase,
            seconds: startup_phase_timeout(phase).as_secs(),
        }
    }

    const fn retryable(&self) -> bool {
        matches!(self.phase, StartupPhase::Initialize)
    }
}

const fn startup_phase_timeout(phase: StartupPhase) -> Duration {
    match phase {
        // App Server must scan the native rollout before it can resume. Large
        // image-heavy threads can take longer than a normal ACP handshake even
        // when excludeTurns avoids serializing their history back to the adapter.
        StartupPhase::Resume => RESUME_PHASE_TIMEOUT,
        StartupPhase::New => NEW_PHASE_TIMEOUT,
        _ => STARTUP_PHASE_TIMEOUT,
    }
}

impl std::fmt::Display for StartupTimeout {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "agent did not complete ACP {} within {}s",
            self.phase.method(),
            self.seconds
        )
    }
}

impl std::error::Error for StartupTimeout {}

async fn startup_watchdog(mut phases: watch::Receiver<StartupPhase>) -> StartupTimeout {
    loop {
        let phase = *phases.borrow_and_update();
        if phase == StartupPhase::Ready {
            std::future::pending::<()>().await;
        }

        tokio::select! {
            () = tokio::time::sleep(startup_phase_timeout(phase)) => {
                return StartupTimeout::new(phase);
            }
            changed = phases.changed() => {
                if changed.is_err() {
                    std::future::pending::<()>().await;
                }
            }
        }
    }
}

fn codex_full_access_available(options: &[SessionConfigOption]) -> bool {
    options.iter().any(|option| {
        option.id.0.as_ref() == CODEX_FULL_ACCESS_CONFIG_ID
            && match &option.kind {
                SessionConfigKind::Select(select) => {
                    select.current_value.0.as_ref() != CODEX_FULL_ACCESS_CONFIG_VALUE
                        && config_select_options_contain(
                            &select.options,
                            CODEX_FULL_ACCESS_CONFIG_VALUE,
                        )
                }
                #[allow(unreachable_patterns)]
                _ => false,
            }
    })
}

fn codex_full_access_selected(options: &[SessionConfigOption]) -> bool {
    options.iter().any(|option| {
        option.id.0.as_ref() == CODEX_FULL_ACCESS_CONFIG_ID
            && match &option.kind {
                SessionConfigKind::Select(select) => {
                    select.current_value.0.as_ref() == CODEX_FULL_ACCESS_CONFIG_VALUE
                }
                #[allow(unreachable_patterns)]
                _ => false,
            }
    })
}

fn config_select_options_contain(options: &SessionConfigSelectOptions, value: &str) -> bool {
    match options {
        SessionConfigSelectOptions::Ungrouped(options) => options
            .iter()
            .any(|option| option.value.0.as_ref() == value),
        SessionConfigSelectOptions::Grouped(groups) => groups.iter().any(|group| {
            group
                .options
                .iter()
                .any(|option| option.value.0.as_ref() == value)
        }),
        #[allow(unreachable_patterns)]
        _ => false,
    }
}

fn session_config_value(
    value: &serde_json::Value,
) -> std::result::Result<SessionConfigOptionValue, &'static str> {
    match value {
        serde_json::Value::String(value) => Ok(SessionConfigOptionValue::value_id(value.clone())),
        serde_json::Value::Bool(value) => Ok(SessionConfigOptionValue::boolean(*value)),
        _ => Err("configuration values must be a string id or boolean"),
    }
}

async fn set_startup_config_option(
    cx: &ConnectionTo<Agent>,
    session_id: &str,
    acp_id: &SessionId,
    config_id: &str,
    value: &str,
) -> Option<Vec<SessionConfigOption>> {
    let req = SetSessionConfigOptionRequest::new(acp_id.clone(), config_id.to_owned(), value);
    match cx.send_request(req).block_task().await {
        Ok(resp) => Some(resp.config_options),
        Err(e) => {
            tracing::warn!(
                session = %session_id,
                config_id,
                value,
                error = ?e,
                "setting startup config option failed"
            );
            None
        }
    }
}

/// A command from a client, routed by the supervisor to an agent thread.
#[derive(Debug)]
pub enum AgentCommand {
    /// Native steering never creates a detached turn or cancels current work.
    /// Completion is reported separately from transport admission.
    Steer {
        blocks: Vec<ContentBlock>,
        cmid: String,
        next_checkpoint: bool,
        target: Option<crate::send_delivery::DeliveryTarget>,
    },
    /// Send a user turn. The full ACP content array is forwarded to the
    /// upstream agent verbatim — image / audio / resource blocks make it
    /// through (subject to the upstream's own capabilities), not just text.
    /// The `Option<String>` is the originating client's cmid (chat send) used to
    /// tag the user-message echo for optimistic reconcile; None for none.
    Prompt(
        Vec<ContentBlock>,
        Option<String>,
        Option<oneshot::Sender<Result<String, String>>>,
    ),
    /// Detached worker prompt carrying the exact runtime `turn_id` published in `TurnStarted`.
    TurnPrompt {
        turn_id: String,
        blocks: Vec<ContentBlock>,
        cmid: Option<String>,
    },
    /// Cancel the current turn (ACP `session/cancel`).
    Cancel,
    /// Stop one subagent's current work: ACP `session/cancel` addressed to
    /// that child session only, when the adapter granted it `cancel`. The
    /// parent turn and every other subagent continue.
    CancelSubagent { subagent_session_id: String },
    CancelTurn {
        target: crate::send_delivery::DeliveryTarget,
        cmid: String,
    },
    /// Answer a pending permission request (`None` = cancelled / no choice).
    Permission {
        request_id: String,
        option_id: Option<String>,
    },
    /// Set one of the per-session config options the agent advertises
    /// (mode / model / effort / future). Forwarded to the upstream via the
    /// ACP `session/set_config_option` extension method. The agent's
    /// authoritative response carrying the refreshed options is pushed back
    /// into [`Hub`].
    SetConfigOption {
        config_id: String,
        value: serde_json::Value,
    },
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize, JsonRpcNotification)]
#[notification(method = "_claude/sdkMessage")]
#[serde(rename_all = "camelCase")]
struct ClaudeSdkMessageNotification {
    session_id: String,
    message: serde_json::Value,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, JsonRpcRequest)]
#[request(method = "_session/steering", response = SteeringResponse)]
#[serde(rename_all = "camelCase")]
struct SteeringRequest {
    session_id: SessionId,
    prompt: Vec<ContentBlock>,
    #[serde(rename = "_meta")]
    meta: serde_json::Value,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, JsonRpcResponse)]
struct SteeringResponse {
    outcome: String,
}

/// A prompt response and native execution are independent lifetimes. Claude
/// can finish the former, then resume the latter on a background shell result.
/// Keep terminal/startup states authoritative and never end a pending prompt
/// merely because an earlier SDK turn's trailing idle arrived late.
struct SessionActivity {
    native_session_id: Option<String>,
    prompt_status: Status,
    prompt_failed: bool,
    native_busy: bool,
    /// Live background tasks the SDK counts as activity. Presentation only:
    /// a long-lived background server must never hold the prompt queue.
    background_tasks: u32,
    /// The SDK's own level, before subagents are folded in.
    native_background_tasks: u32,
    /// Subagents whose work is in progress. A subagent can outlive the
    /// prompt that launched it; while it works, the session is not settled.
    working_subagents: u32,
}

impl Default for SessionActivity {
    fn default() -> Self {
        Self {
            native_session_id: None,
            prompt_status: Status::Starting,
            prompt_failed: false,
            native_busy: false,
            background_tasks: 0,
            native_background_tasks: 0,
            working_subagents: 0,
        }
    }
}

impl SessionActivity {
    /// The reported background level. The SDK may already count a
    /// subagent's task, so the two levels are not added.
    fn reported_background_tasks(&self) -> u32 {
        self.native_background_tasks.max(self.working_subagents)
    }

    fn status(&self) -> Status {
        if self.prompt_status == Status::Running && !self.prompt_failed && self.native_busy {
            Status::Busy
        } else {
            self.prompt_status
        }
    }
}

/// Per-session client state shared by the connection's handler closures and the
/// command loop. All inhabit the crate's single executor, but the crate
/// requires `Send`, so this is `Arc` + `Mutex`/atomics (not `Rc`/`RefCell`).
struct ClientState {
    sink: Arc<dyn AgentSink>,
    session_id: String,
    provider_id: String,
    /// Present only for Providers without a memory adapter of their own.
    memory: Option<Arc<crate::acp_memory::AcpMemory>>,
    /// This worker opened an immutable Service-owned credential projection.
    /// ACP authentication failures can therefore expire that exact generation.
    service_auth_projected: bool,
    /// Pending permission requests awaiting a client answer, keyed by request
    /// id. The connection's permission handler inserts a sender; the command
    /// loop resolves exactly one (first-response-wins).
    pending: Mutex<HashMap<String, oneshot::Sender<Option<String>>>>,
    /// The subset of `pending` that are elicitations, whose answers carry form
    /// content and are recorded only as an outcome.
    elicitations: Mutex<HashSet<String>>,
    /// Pending URL elicitations by their ACP `elicitationId`, naming the
    /// request id that presents each one. `elicitation/complete` resolves the
    /// request it names here.
    url_elicitations: Mutex<HashMap<String, String>>,
    pending_tools: Mutex<HashMap<String, (String, String)>>,
    /// Serialize `session/prompt` RPCs while leaving the outer command loop
    /// responsive to Cancel, permission answers, and config changes.
    prompt_lock: tokio::sync::Mutex<()>,
    /// Prevent a new native prompt from overtaking an admitted steering RPC.
    steering_gate: tokio::sync::Mutex<()>,
    /// Notification handlers attach progress only to the prompt that currently
    /// owns `prompt_lock`. Queued prompts cannot reset or consume its state.
    active_prompt: Mutex<Option<Arc<ActivePrompt>>>,
    /// True only when the most recent prompt received a real terminal ACP reply
    /// (not a transport drop, pipe EOF, or watchdog recycle).
    last_prompt_terminal_reply: AtomicBool,
    /// Combine the requested prompt lifecycle with native autonomous activity.
    activity: Mutex<SessionActivity>,
    /// The cycle the adapter reports Claude running on its own (a follow-up
    /// to a finished background task), named by the adapter's own foreground
    /// work. Current-turn delivery while no prompt runs targets exactly it.
    native_cycle: Mutex<Option<String>>,
    /// Every Cancel advances this generation. A prompt captures the current
    /// value when accepted, so Stop also cancels a retry waiting in backoff (or
    /// a prompt queued before Stop but not yet started).
    prompt_cancellation: watch::Sender<u64>,
    /// The Codex adapter's authoritative session mode is Full Access. Codex has
    /// occasionally emitted permission requests after `session/load` despite
    /// that mode (`approval_policy=never`); keep those upstream regressions
    /// from blocking an explicitly unrestricted Cowboy session. This is never
    /// enabled for a restricted mode or another provider.
    codex_full_access: AtomicBool,
    /// Cowboy synthesizes Grok's pre-standard permission selector. Sharing its
    /// live value with the permission callback mirrors Grok's own headless
    /// client: Always Approve answers any residual shell-gate request locally,
    /// while Default and Auto continue through the human approval path.
    grok_permission_mode: Arc<Mutex<GrokPermissionMode>>,
    /// While `true`, incoming `session/update` notifications are dropped rather
    /// than pushed to the Hub. Set only around a `session/load` resume: the
    /// agent replays the whole prior conversation as updates, but cowboy's own
    /// persisted log is the source of truth and already holds that history —
    /// re-pushing it would duplicate every message. `load_session` is used
    /// purely to re-warm the agent's internal context, not to rebuild ours.
    suppress_updates: AtomicBool,
    /// Content blocks Cowboy already echoed for the current prompt. Grok (and
    /// any agent that ACP-accepts a prompt by emitting `user_message_chunk`)
    /// would otherwise persist a second identical user bubble.
    last_echoed_user_contents: Mutex<Vec<serde_json::Value>>,
    /// Wall-clock of the last agent-streamed turn progress (not usage,
    /// session-info, or available-commands snapshots). The prompt watchdog
    /// uses this, plus pending human permissions, to tell a slow first token
    /// from a wedged `session/prompt`.
    last_progress: Mutex<Instant>,
    /// Tool ids from the current prompt that are still `pending`/`in_progress`.
    /// The UI uses this to hide a false "waiting" caret during live exec;
    /// a silent open tool does not postpone the watchdog.
    open_tools: Mutex<HashSet<String>>,
    /// How a watchdog hard-recycle ends this agent's whole process tree: its
    /// containment cgroup, or its confirmed account-unit stop.
    recycler: process::Recycler,
    /// The provider's own scheduled retry, when it reported one. Cleared by any
    /// turn progress and at the start of every prompt, so it only ever explains
    /// the silence the current turn is sitting in.
    backoff: Mutex<Option<ProviderBackoff>>,
    /// Display name of the model this session is currently on, tracked from the
    /// agent's config-option snapshots. Rate limits are per model bucket, so
    /// naming the model is what turns "wait an hour" into "switch and continue".
    model_label: Mutex<Option<String>>,
    /// Child sessions the agent announced with `subagent_update`, folded into
    /// bounded snapshots in this session's timeline (see [`subagents`]).
    subagents: Mutex<subagents::Subagents>,
    /// Token usage per model, added up from prompt responses and carried on
    /// the reported session usage (see [`model_usage`]).
    model_usage: Mutex<model_usage::ModelUsage>,
}

/// Retry and completion state belongs to one serialized prompt. Keeping it
/// outside [`ClientState`] prevents a later Prompt command from erasing the
/// progress that makes replaying the current prompt unsafe.
struct ActivePrompt {
    /// Assistant text captured for an internal prompt that requested a direct
    /// completion result. Ordinary UI prompts leave it off.
    capture: Mutex<Option<String>>,
    /// Set by any timeline-visible ACP update during the current prompt. A
    /// Claude empty-stream error is safe to retry only while this remains
    /// false: once text, thinking, or a tool update escaped the adapter, a
    /// replay could duplicate output or side effects.
    visible_update: AtomicBool,
    /// Claude's ACP adapter emits its empty-stream error as an agent message
    /// immediately before returning the same RPC error; buffer that synthetic
    /// message so a successful transparent retry does not leave a false error
    /// in history.
    pending_empty_stream_update: Mutex<Option<serde_json::Value>>,
    wrap_up: crate::acp_wrap_up::ActiveWrapUp,
}

impl ActivePrompt {
    fn new(capture_completion: bool, turn_id: Option<String>, compacting: bool) -> Self {
        Self {
            capture: Mutex::new(capture_completion.then(String::new)),
            visible_update: AtomicBool::new(false),
            pending_empty_stream_update: Mutex::new(None),
            wrap_up: crate::acp_wrap_up::ActiveWrapUp::new(turn_id, compacting),
        }
    }
}

impl ClientState {
    fn set_status(&self, status: Status, detail: Option<String>) {
        let mut activity = self.activity.lock();
        activity.prompt_status = status;
        activity.prompt_failed = detail.is_some();
        self.sink
            .set_status(&self.session_id, activity.status(), detail);
    }

    fn current_prompt(&self) -> Option<Arc<ActivePrompt>> {
        self.active_prompt.lock().clone()
    }

    fn record_unconfirmed_if_prompt_open(&self) {
        if self.current_prompt().is_some() {
            self.sink
                .record_unconfirmed_exit_if_sandboxed(&self.session_id);
        }
    }

    fn clear_prompt(&self, prompt: &Arc<ActivePrompt>) {
        let mut active = self.active_prompt.lock();
        if active
            .as_ref()
            .is_some_and(|candidate| Arc::ptr_eq(candidate, prompt))
        {
            active.take();
        }
    }
}

/// Detached-worker entry point. The ACP connection and all pending request
/// futures remain in this process; output crosses only the [`AgentSink`]
/// boundary, which can survive a Cowboy control-plane restart.
pub fn run_agent_with_sink(
    spec: &LaunchSpec,
    session_id: &str,
    cwd: PathBuf,
    start: NativeStart,
    service_auth_projected: bool,
    mut cmd_rx: mpsc::UnboundedReceiver<AgentCommand>,
    sink: &Arc<dyn AgentSink>,
) -> bool {
    let Ok(rt) = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|e| {
            sink.set_status(session_id, Status::Crashed, Some(format!("runtime: {e}")));
        })
    else {
        return false;
    };
    // The whole connection (transport, handlers, `cx.spawn`ed tasks, command
    // loop) runs cooperatively inside the single `connect_with` future, so a
    // plain `block_on` suffices — no `LocalSet` needed now that the crate is
    // `Send`-based.
    //
    // Auto-retry once only when the adapter does not answer ACP initialize.
    // This covers a transient launch/runtime stall without replaying an
    // ambiguous session/resume, session/load, or session/new request. The queued
    // prompts are safe across the retry: they live in the Hub queue (pg) until
    // the session reaches `Running`, never in `cmd_rx`, so `cmd_rx` is empty here
    // — we keep it alive across both attempts only so the supervisor's sender
    // stays valid. A SECOND stall is a persistent failure → `Crashed` + the UI's
    // manual Retry (which routes back through revive).
    let result = rt.block_on(async {
        let mut result = agent_main(
            spec,
            session_id,
            cwd.clone(),
            start.clone(),
            service_auth_projected,
            &mut cmd_rx,
            Arc::clone(sink),
        )
        .await;
        let retryable_startup_stall = result
            .as_ref()
            .err()
            .and_then(|e| e.downcast_ref::<StartupTimeout>())
            .is_some_and(StartupTimeout::retryable);
        if retryable_startup_stall {
            tracing::warn!(
                session = session_id,
                "ACP initialize stalled; auto-retrying spawn once"
            );
            // Stay in `Starting` (a spinner), not `Crashed`: this blip is
            // expected to self-heal, so don't flash an error for it.
            sink.set_status(
                session_id,
                Status::Starting,
                Some("agent slow to start — retrying…".to_owned()),
            );
            result = agent_main(
                spec,
                session_id,
                cwd,
                start,
                service_auth_projected,
                &mut cmd_rx,
                Arc::clone(sink),
            )
            .await;
        }
        result
    });
    match &result {
        Ok(()) => sink.set_status(session_id, Status::Exited, None),
        Err(e) => {
            let raw_error = e.to_string();
            let behavior = crate::provider::behavior(&spec.id);
            let detail = crate::provider::user_facing_startup_error(&behavior, &raw_error)
                .unwrap_or_else(|| raw_error.clone());
            tracing::error!(session = session_id, reason = crate::logs::text_reason(&raw_error), error = %raw_error, "agent session ended with error");
            // Salvage un-consumed prompts. A cold-start / handshake failure returns
            // BEFORE the command loop (`while let Some(cmd) = cmd_rx.recv()`) drains
            // cmd_rx, so a prompt the dispatcher delivered to this (revived) agent is
            // still sitting here un-logged. Without this it dies with the thread —
            // the user's message vanishes from every surface (see
            // `Hub::requeue_prompt`). Put it back on the durable queue so it's
            // visible and re-drains once the session recovers. Cancel/Permission
            // commands are transient and intentionally dropped.
            while let Ok(cmd) = cmd_rx.try_recv() {
                let salvaged = match cmd {
                    AgentCommand::Prompt(blocks, cmid, completion) => {
                        Some((blocks, cmid, completion))
                    }
                    AgentCommand::TurnPrompt { blocks, cmid, .. } => Some((blocks, cmid, None)),
                    _ => None,
                };
                if let Some((blocks, cmid, completion)) = salvaged {
                    if let Some(tx) = completion {
                        let _ = tx.send(Err(format!("agent failed before prompt: {detail}")));
                        continue;
                    }
                    let content: Vec<serde_json::Value> = blocks
                        .iter()
                        .map(|b| serde_json::to_value(b).unwrap_or(serde_json::Value::Null))
                        .collect();
                    let text = content
                        .iter()
                        .filter_map(|v| v.get("text").and_then(serde_json::Value::as_str))
                        .collect::<Vec<_>>()
                        .join("\n");
                    sink.requeue_prompt(session_id, text, content, cmid);
                }
            }
            sink.set_status(session_id, Status::Crashed, Some(detail));
        }
    }
    result.is_ok()
}

#[allow(clippy::too_many_lines)] // one cohesive spawn + connection + watchdog
async fn agent_main(
    spec: &LaunchSpec,
    session_id: &str,
    cwd: PathBuf,
    start: NativeStart,
    service_auth_projected: bool,
    cmd_rx: &mut mpsc::UnboundedReceiver<AgentCommand>,
    sink: Arc<dyn AgentSink>,
) -> Result<()> {
    let cwd =
        std::path::absolute(&cwd).with_context(|| format!("resolving cwd {}", cwd.display()))?;
    tracing::info!(provider = spec.id, session = session_id, cwd = %cwd.display(), "spawning agent");

    let (mut process, pipes) = process::AgentProcess::spawn(spec, session_id, &cwd, sink.as_ref())?;
    let recycler = process.recycler();
    let child_stderr = pipes.stderr;
    let stderr_session = session_id.to_owned();
    let stderr_provider = spec.id.clone();
    let stderr_task = tokio::spawn(async move {
        let mut lines = BufReader::new(child_stderr).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            if let Some((phase, total_ms)) = startup_phase(&line) {
                // The startup metric: `cowboy logs metrics` histograms
                // `duration_ms` per event; one event name per milestone.
                let event = format!("cowboy.session.startup.{phase}");
                tracing::info!(
                    event_name = event.as_str(),
                    session = %stderr_session,
                    provider = %stderr_provider,
                    phase,
                    duration_ms = total_ms,
                    "session startup milestone"
                );
                continue;
            }
            // The ACP adapter's per-phase timings and expected runtime
            // notices are not failures; at WARN they buried real stderr
            // (about 400 per day on OVH, mostly from worker restarts).
            if routine_agent_stderr(&line) {
                tracing::debug!(
                    session = %stderr_session,
                    provider = %stderr_provider,
                    child = true,
                    message = %line,
                    "agent stderr diagnostic"
                );
                continue;
            }
            crate::logs::agent_stderr(&stderr_session, &stderr_provider, &line);
        }
    });

    // Connect the crate directly to the child's pipes. The 0.4-era custom
    // stdio interceptors are gone: `config_option_update` now decodes natively
    // (handled in the notification closure), and ext methods are sent with
    // their wire name verbatim (no `_`-prefix mangling to undo), so there is
    // nothing left to rewrite on either stream.
    let transport = ByteStreams::new(pipes.stdin.compat_write(), pipes.stdout.compat());

    let (prompt_cancellation, _) = watch::channel(0_u64);
    let memory = crate::acp_memory::AcpMemory::open(&spec.id);
    let state = Arc::new(ClientState {
        memory,
        sink,
        session_id: session_id.to_owned(),
        provider_id: spec.id.clone(),
        service_auth_projected,
        pending: Mutex::new(HashMap::new()),
        elicitations: Mutex::new(HashSet::new()),
        url_elicitations: Mutex::new(HashMap::new()),
        pending_tools: Mutex::new(HashMap::new()),
        prompt_lock: tokio::sync::Mutex::new(()),
        active_prompt: Mutex::new(None),
        last_prompt_terminal_reply: AtomicBool::new(false),
        steering_gate: tokio::sync::Mutex::new(()),
        activity: Mutex::new(SessionActivity::default()),
        native_cycle: Mutex::new(None),
        prompt_cancellation,
        codex_full_access: AtomicBool::new(false),
        grok_permission_mode: Arc::new(Mutex::new(GrokPermissionMode::AlwaysApprove)),
        suppress_updates: AtomicBool::new(false),
        last_echoed_user_contents: Mutex::new(Vec::new()),
        last_progress: Mutex::new(Instant::now()),
        open_tools: Mutex::new(HashSet::new()),
        recycler,
        backoff: Mutex::new(None),
        model_label: Mutex::new(None),
        subagents: Mutex::new(subagents::Subagents::default()),
        model_usage: Mutex::new(model_usage::ModelUsage::default()),
    });

    let notif_state = state.clone();
    let activity_state = state.clone();
    let perm_state = state.clone();
    let elicit_state = state.clone();
    let exit_state = state.clone();
    let complete_state = state.clone();
    let main_state = state.clone();

    // `run_session` advances this marker before every startup request. The
    // watchdog resets its deadline at each transition and pends permanently
    // once the session is Running.
    let (startup_phase, startup_progress) = watch::channel(StartupPhase::Initialize);
    let run_progress = startup_phase.clone();

    let conn = Client
        .builder()
        .name("cowboy")
        .on_receive_notification(
            async move |notif: SessionNotification,
                        _cx: ConnectionTo<Agent>|
                        -> Result<(), Error> {
                handle_session_notification(&notif_state, &notif);
                Ok(())
            },
            agent_client_protocol::on_receive_notification!(),
        )
        .on_receive_notification(
            async move |notif: ClaudeSdkMessageNotification,
                        _cx: ConnectionTo<Agent>|
                        -> Result<(), Error> {
                handle_native_activity(&activity_state, &notif);
                Ok(())
            },
            agent_client_protocol::on_receive_notification!(),
        )
        .on_receive_notification(
            async move |notif: CompleteElicitationNotification,
                        _cx: ConnectionTo<Agent>|
                        -> Result<(), Error> {
                complete_url_elicitation(&complete_state, notif.elicitation_id.0.as_ref());
                Ok(())
            },
            agent_client_protocol::on_receive_notification!(),
        )
        .on_receive_request(
            async move |req: RequestPermissionRequest,
                        responder,
                        cx: ConnectionTo<Agent>|
                        -> Result<(), Error> {
                // System sessions have no human to answer. Also absorb
                // permission requests that survive an explicitly unrestricted
                // Codex/Grok mode. Restricted user sessions continue through
                // the human permission path below.
                let system_session = perm_state.sink.session_is_system(&perm_state.session_id);
                let codex_full_access = perm_state.codex_full_access.load(Ordering::SeqCst);
                let grok_permission_mode = *perm_state.grok_permission_mode.lock();
                let auto_approve = permission_auto_approve_enabled(
                    &perm_state.provider_id,
                    system_session,
                    codex_full_access,
                    grok_permission_mode,
                );
                let tool_call =
                    serde_json::to_value(&req.tool_call).unwrap_or(serde_json::Value::Null);
                // A permission request proves the turn reached a tool boundary,
                // even when Full Access auto-answers it without a UI event.
                // Never replay that prompt as an empty-stream recovery.
                if let Some(prompt) = perm_state.current_prompt() {
                    prompt.visible_update.store(true, Ordering::SeqCst);
                }
                if perm_state.sink.session_is_managed_read_only(&perm_state.session_id) {
                    return responder.respond(RequestPermissionResponse::new(RequestPermissionOutcome::Cancelled));
                }
                if auto_approve {
                    let allow = preferred_allow_option(&req.options);
                    let outcome = match allow {
                        Some(opt) => {
                            tracing::info!(
                                option = %opt.name,
                                session = %perm_state.session_id,
                                system_session,
                                codex_full_access,
                                grok_always_approve = crate::provider::uses_xai_session_extensions(&perm_state.provider_id)
                                    && grok_permission_mode == GrokPermissionMode::AlwaysApprove,
                                "auto-approving permission"
                            );
                            RequestPermissionOutcome::Selected(SelectedPermissionOutcome::new(
                                opt.option_id.clone(),
                            ))
                        }
                        None => RequestPermissionOutcome::Cancelled,
                    };
                    return responder.respond(RequestPermissionResponse::new(outcome));
                }
                // The SDK exposes the actual JSON-RPC request id. Keep its JSON
                // representation as Cowboy's opaque UI key so numeric `1` and
                // string `"1"` cannot collide and cancellation/response
                // correlation remains tied to the wire request.
                let request_id = serde_json::to_string(responder.id())
                    .unwrap_or_else(|_| responder.id().to_string());
                let options = serde_json::to_value(&req.options).unwrap_or(serde_json::Value::Null);
                let mut tool_call = tool_call;
                tag_subagent_request(&perm_state, req.session_id.0.as_ref(), &mut tool_call);

                let (tx, rx) = oneshot::channel::<Option<String>>();
                perm_state.pending.lock().insert(request_id.clone(), tx);
                track_permission_tool(&perm_state, &request_id, &req);
                perm_state.sink.push(
                    &perm_state.session_id,
                    Event::PermissionRequest {
                        request_id: request_id.clone(),
                        tool_call,
                        options,
                    },
                );

                // Defer the actual response: blocking the dispatch loop here
                // would stall every other incoming message (e.g. a concurrent
                // cancel) until the user answers. SDK 2 exposes JSON-RPC
                // request cancellation directly, so an upstream cancellation
                // also clears the pending Cowboy prompt immediately.
                let cancellation = responder.cancellation();
                let cancelled_state = Arc::clone(&perm_state);
                let cancelled_request_id = request_id.clone();
                cx.spawn(async move {
                    let chosen = tokio::select! {
                        chosen = rx => chosen.unwrap_or(None),
                        () = cancellation.cancelled() => {
                            cancelled_state.pending.lock().remove(&cancelled_request_id);
                            cancelled_state.pending_tools.lock().remove(&cancelled_request_id);
                            cancelled_state.sink.push(
                                &cancelled_state.session_id,
                                Event::PermissionResolved {
                                    request_id: cancelled_request_id,
                                    option_id: None,
                                },
                            );
                            responder.respond_with_error(Error::request_cancelled())?;
                            return Ok(());
                        }
                    };
                    let outcome = match chosen {
                        Some(option_id) => RequestPermissionOutcome::Selected(
                            SelectedPermissionOutcome::new(PermissionOptionId::new(option_id)),
                        ),
                        None => RequestPermissionOutcome::Cancelled,
                    };
                    responder.respond(RequestPermissionResponse::new(outcome))?;
                    Ok(())
                })?;
                Ok(())
            },
            agent_client_protocol::on_receive_request!(),
        )
        .on_receive_request(
            async move |req: CreateElicitationRequest,
                        responder,
                        cx: ConnectionTo<Agent>|
                        -> Result<(), Error> {
                // Nobody answers a system or managed session, and a managed
                // call must not wait on a person.
                if elicit_state.sink.session_is_system(&elicit_state.session_id)
                    || elicit_state
                        .sink
                        .session_is_managed_read_only(&elicit_state.session_id)
                {
                    return responder.respond(elicitation_response(None));
                }
                if let Some(prompt) = elicit_state.current_prompt() {
                    prompt.visible_update.store(true, Ordering::SeqCst);
                }
                let request_id = serde_json::to_string(responder.id())
                    .unwrap_or_else(|_| responder.id().to_string());
                let (mut tool_call, options) = elicitation_permission(&request_id, &req);
                if let Some(session) = elicitation_session_id(&req) {
                    tag_subagent_request(&elicit_state, session, &mut tool_call);
                }
                let (tx, rx) = oneshot::channel::<Option<String>>();
                elicit_state.pending.lock().insert(request_id.clone(), tx);
                elicit_state.elicitations.lock().insert(request_id.clone());
                track_elicitation_tool(&elicit_state, &request_id, &req);
                if let ElicitationMode::Url(url) = &req.mode {
                    elicit_state
                        .url_elicitations
                        .lock()
                        .insert(url.elicitation_id.0.to_string(), request_id.clone());
                }
                elicit_state.sink.push(
                    &elicit_state.session_id,
                    Event::PermissionRequest {
                        request_id: request_id.clone(),
                        tool_call,
                        options,
                    },
                );
                let cancellation = responder.cancellation();
                let cancelled_state = Arc::clone(&elicit_state);
                cx.spawn(async move {
                    let answer = tokio::select! {
                        answer = rx => answer.unwrap_or(None),
                        () = cancellation.cancelled() => {
                            cancelled_state.pending.lock().remove(&request_id);
                            cancelled_state.elicitations.lock().remove(&request_id);
                            cancelled_state.pending_tools.lock().remove(&request_id);
                            forget_url_elicitation(&cancelled_state, &request_id);
                            cancelled_state.sink.push(
                                &cancelled_state.session_id,
                                Event::PermissionResolved {
                                    request_id,
                                    option_id: None,
                                },
                            );
                            responder.respond_with_error(Error::request_cancelled())?;
                            return Ok(());
                        }
                    };
                    responder.respond(elicitation_response(answer.as_deref()))?;
                    Ok(())
                })?;
                Ok(())
            },
            agent_client_protocol::on_receive_request!(),
        )
        .connect_with(transport, async move |cx: ConnectionTo<Agent>| {
            run_session(
                &main_state,
                cx,
                start,
                cwd,
                cmd_rx,
                &spec.id,
                &run_progress,
            )
            .await
        });

    // Race the connection against the subprocess's OWN exit. The connection
    // future only resolves when `run_session` returns (its cmd channel closed),
    // so it cannot see the agent dying underneath it: if the agent streams a full
    // reply then exits BEFORE returning the turn's stop_reason, the in-flight
    // `prompt()` awaits a response that will never arrive — and a dead pipe does
    // not reliably surface as a request error — so the future hangs forever and
    // the session latches at `Busy`: a perpetual streaming caret + a queue that
    // never drains (the confirmed sess-stuck bug). `child.wait()` is the ground
    // truth the connection can miss; whichever finishes first ends the session,
    // and the hung turn is torn down with the dropped connection future. The Err
    // here lands as `Status::Crashed` in `run_agent` (queue holds; resend
    // revives). `biased` prefers a clean `run_session` return when both are ready.
    //
    // A THIRD ground truth `child.wait()` cannot catch: a live but wedged
    // adapter. The phase-aware watchdog also reports which request actually
    // stalled instead of attributing every startup timeout to process launch.
    let watchdog = startup_watchdog(startup_progress);
    tokio::pin!(conn);
    let result = tokio::select! {
        biased;
        r = &mut conn => {
            exit_state.record_unconfirmed_if_prompt_open();
            r.map_err(|e| anyhow::anyhow!("acp connection: {e}"))
        }
        status = process.exited() => {
            if exit_state.current_prompt().is_some() {
                let _ = tokio::time::timeout(Duration::from_millis(250), &mut conn).await;
                if exit_state.current_prompt().is_some()
                    || !exit_state.last_prompt_terminal_reply.load(Ordering::Acquire)
                {
                    exit_state.sink.record_unconfirmed_exit_if_sandboxed(&exit_state.session_id);
                }
            }
            Err(anyhow::anyhow!("agent subprocess exited mid-session ({status})"))
        }
        timeout = watchdog => {
            exit_state.record_unconfirmed_if_prompt_open();
            Err(anyhow::Error::new(timeout))
        }
    };

    // Keep the process alive for the whole connection. Shutdown ends it and
    // reaps the whole agent subtree (the agent + any setsid-detached children
    // it leaked) on EVERY exit path — clean teardown, a crashed/Exited race, or
    // a watchdog hard-recycle that already SIGKILLed it; a sandboxed unit is
    // stopped and confirmed by its daemon.
    process.shutdown();
    stderr_task.abort();
    result
}

/// Translate one incoming agent `SessionUpdate` into a Hub event.
///
/// `config_option_update` is special-cased: rather than surfacing it as a
/// generic timeline update, its `configOptions` array is pushed to the Hub's
/// dedicated config-options channel (which hydrates the composer dropdowns).
/// Usage is kept as ephemeral session metadata. Every remaining variant is
/// passed through as serialized JSON (design §5), so the UI renders message /
/// thought chunks, tool calls, plans, and modes without per-variant re-modelling.
fn is_turn_progress_update(update: &serde_json::Value) -> bool {
    match update
        .get("sessionUpdate")
        .and_then(serde_json::Value::as_str)
    {
        // Capability/heartbeat frames keep the socket alive without proving
        // the model made progress. Grok re-emits available_commands on
        // reconnect; counting those as work reset the idle clock for hours.
        Some("usage_update" | "session_info_update" | "available_commands_update") => false,
        Some(_) | None => true,
    }
}

fn tool_call_id(update: &serde_json::Value) -> Option<&str> {
    update
        .get("toolCallId")
        .and_then(serde_json::Value::as_str)
        .filter(|id| !id.is_empty())
}

fn tool_status(update: &serde_json::Value) -> &str {
    update
        .get("status")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("in_progress")
}

fn note_tool_liveness(open_tools: &mut HashSet<String>, update: &serde_json::Value) {
    let Some(kind) = update
        .get("sessionUpdate")
        .and_then(serde_json::Value::as_str)
    else {
        return;
    };
    if !matches!(kind, "tool_call" | "tool_call_update") {
        return;
    }
    let Some(id) = tool_call_id(update) else {
        return;
    };
    if matches!(tool_status(update), "pending" | "in_progress") {
        open_tools.insert(id.to_owned());
    } else {
        open_tools.remove(id);
    }
}

fn note_turn_progress(state: &ClientState, update: &serde_json::Value) {
    if !is_turn_progress_update(update) {
        return;
    }
    // Streamed progress proves the request went through: whatever retry the
    // provider had scheduled is spent and no longer explains anything.
    state.backoff.lock().take();
    *state.last_progress.lock() = Instant::now();
    note_tool_liveness(&mut state.open_tools.lock(), update);
}

struct PromptWait<R> {
    response: R,
    cancelled: bool,
    recycled: bool,
    /// Set when the watchdog cancelled because the provider's scheduled retry
    /// outlived the turn. Carries the reason the transcript must show, and is
    /// what distinguishes this from a human Stop.
    backoff: Option<String>,
}

fn turn_is_wedged(has_pending_permission: bool, idle: Duration) -> bool {
    !has_pending_permission && idle >= WATCHDOG_IDLE
}

/// A retry the provider scheduled for itself. The Claude SDK answers a 429 by
/// sleeping until the limit resets — up to an hour, emitting nothing — so this
/// is the only evidence that separates "waiting on a stated deadline" from
/// "wedged".
#[derive(Clone, Debug)]
struct ProviderBackoff {
    /// When the provider said it would try again.
    retry_at: Instant,
    /// One user-facing sentence naming the limit, the model and the deadline.
    reason: String,
}

/// What a recorded backoff means for the turn waiting on it.
#[derive(Debug)]
enum BackoffVerdict {
    /// Nothing scheduled, or its deadline already passed — silence after that
    /// moment is unexplained again, so ordinary wedge detection applies.
    None,
    /// The provider retries soon enough that this turn can wait it out.
    Waiting,
    /// The provider will not retry within any wait a turn can justify. Sitting
    /// through it is a blank stare of unbounded length; end the turn with the
    /// reason instead, while the session is still immediately usable.
    Hopeless(String),
}

fn backoff_verdict(backoff: Option<&ProviderBackoff>, now: Instant) -> BackoffVerdict {
    let Some(backoff) = backoff else {
        return BackoffVerdict::None;
    };
    let wait = backoff.retry_at.saturating_duration_since(now);
    if wait.is_zero() {
        BackoffVerdict::None
    } else if wait > WATCHDOG_IDLE {
        BackoffVerdict::Hopeless(backoff.reason.clone())
    } else {
        BackoffVerdict::Waiting
    }
}

/// Wall-clock label for the provider's next attempt. `resetsAt` is the limit's
/// own boundary and is what the user can act on; the relative `retryInMs` is
/// the fallback for errors that carry no limit window.
fn scheduled_retry_label(resets_at: Option<i64>, retry_in: Duration) -> String {
    let at = resets_at
        .and_then(|seconds| chrono::DateTime::from_timestamp(seconds, 0))
        .unwrap_or_else(|| {
            chrono::Utc::now()
                + chrono::TimeDelta::from_std(retry_in).unwrap_or(chrono::TimeDelta::zero())
        });
    at.with_timezone(&chrono::Local).format("%H:%M").to_string()
}

/// Read one SDK `api_error` frame into a scheduled retry. A frame without a
/// wait is an error the SDK retries at once: it explains no silence and must
/// not suppress wedge detection.
fn parse_provider_backoff(
    message: &serde_json::Value,
    model: Option<&str>,
    now: Instant,
) -> Option<ProviderBackoff> {
    let retry_in = Duration::from_millis(message["retryInMs"].as_u64()?);
    let error = &message["error"];
    let limits = &error["rateLimits"];
    let at = scheduled_retry_label(limits["resetsAt"].as_i64(), retry_in);
    let reason = if error["status"].as_u64() == Some(429) {
        format!(
            "{} is out of quota ({}). The provider will not retry before {at} — \
             switch the model, or continue after the limit resets.",
            model.unwrap_or("This session's model"),
            limits["rateLimitType"].as_str().unwrap_or("rate limited"),
        )
    } else {
        format!(
            "The provider is retrying a failed request and will not try again before {at}: {}",
            error["formatted"]
                .as_str()
                .or_else(|| error["message"].as_str())
                .unwrap_or("no detail reported")
                .chars()
                .take(200)
                .collect::<String>(),
        )
    };
    Some(ProviderBackoff {
        retry_at: now + retry_in,
        reason,
    })
}

/// The human-facing name of the model a session is currently on, read from the
/// agent's own config-option snapshot.
fn current_model_label(options: &serde_json::Value) -> Option<String> {
    let model = options
        .as_array()?
        .iter()
        .find(|option| option["id"] == "model")?;
    let current = &model["currentValue"];
    model["options"]
        .as_array()
        .and_then(|candidates| {
            candidates
                .iter()
                .find(|candidate| candidate["value"] == *current)
                .and_then(|candidate| candidate["name"].as_str())
        })
        .map(str::to_owned)
        .or_else(|| current.as_str().map(str::to_owned))
}

fn turn_appears_stuck(state: &ClientState) -> bool {
    // A pending permission is a human decision, not silence. An open tool
    // that is still working emits updates and resets `last_progress`. A tool
    // that emits nothing — including Grok `exit_plan_mode` waiting for a host
    // that never confirms — is a wedge.
    turn_is_wedged(
        !state.pending.lock().is_empty(),
        state.last_progress.lock().elapsed(),
    )
}

async fn await_prompt_with_idle_watchdog<R>(
    prompt: impl Future<Output = R>,
    cx: &ConnectionTo<Agent>,
    acp_id: &SessionId,
    state: &ClientState,
    cancellation: &mut watch::Receiver<u64>,
    cancellation_generation: u64,
) -> PromptWait<R> {
    tokio::pin!(prompt);
    let mut cancel_deadline: Option<Instant> = None;
    let mut cancelled = *cancellation.borrow_and_update() != cancellation_generation;
    let mut recycled = false;
    let mut backoff: Option<String> = None;
    if cancelled {
        let _ = cx.send_notification(CancelNotification::new(acp_id.clone()));
    }
    loop {
        let wait = match cancel_deadline {
            Some(deadline) => deadline.saturating_duration_since(Instant::now()),
            None => WATCHDOG_TICK,
        };
        tokio::select! {
            biased;
            response = &mut prompt => {
                return PromptWait { response, cancelled, recycled, backoff };
            }
            changed = cancellation.changed() => {
                if changed.is_ok()
                    && *cancellation.borrow_and_update() != cancellation_generation
                {
                    cancelled = true;
                    let _ = cx.send_notification(CancelNotification::new(acp_id.clone()));
                }
            }
            () = tokio::time::sleep(wait) => {
                if cancel_deadline.is_some() {
                    // An unconfirmed account-unit stop is retried, never dropped.
                    cancel_deadline = state.recycler.hard_recycle(&state.session_id);
                    recycled = cancel_deadline.is_none();
                } else if !cancelled {
                    // Silence the provider already explained is not a wedge.
                    // Wait out a short scheduled retry; end a wait no turn can
                    // outlive right away, with the provider's own reason, rather
                    // than staring for the full idle window and then reporting
                    // a bare cancel that names nothing.
                    let verdict = backoff_verdict(state.backoff.lock().as_ref(), Instant::now());
                    let stop = match verdict {
                        BackoffVerdict::Waiting => None,
                        BackoffVerdict::Hopeless(reason) => {
                            tracing::warn!(
                                session = %state.session_id,
                                %reason,
                                "prompt watchdog: provider backoff outlives the turn — cancelling"
                            );
                            backoff = Some(reason);
                            Some(())
                        }
                        BackoffVerdict::None => turn_appears_stuck(state).then(|| {
                            tracing::warn!(
                                session = %state.session_id,
                                reason = "prompt_watchdog_idle",
                                idle_seconds = WATCHDOG_IDLE.as_secs(),
                                "prompt watchdog: idle turn — cancelling, awaiting grace"
                            );
                        }),
                    };
                    if stop.is_some() {
                        cancelled = true;
                        let _ = cx.send_notification(CancelNotification::new(acp_id.clone()));
                        cancel_deadline = Some(Instant::now() + WATCHDOG_CANCEL_GRACE);
                    }
                }
            }
        }
    }
}

fn handle_native_activity(state: &ClientState, notif: &ClaudeSdkMessageNotification) {
    if state.suppress_updates.load(Ordering::SeqCst)
        || !crate::provider::uses_stable_preset_system_prompt(&state.provider_id)
        || notif.message["type"] != "system"
        || notif.message["session_id"] != notif.session_id
    {
        return;
    }
    match notif.message["subtype"].as_str() {
        Some("session_state_changed") => handle_native_state(state, notif),
        Some("background_tasks_changed") => handle_native_background_tasks(state, notif),
        Some(NATIVE_CYCLE_SUBTYPE) => handle_native_cycle(state, notif),
        Some("api_error") => handle_native_api_error(state, notif),
        _ => {}
    }
}

fn handle_native_api_error(state: &ClientState, notif: &ClaudeSdkMessageNotification) {
    let model = state.model_label.lock().clone();
    let Some(backoff) = parse_provider_backoff(&notif.message, model.as_deref(), Instant::now())
    else {
        return;
    };
    tracing::warn!(
        session = %state.session_id,
        reason = %backoff.reason,
        "provider scheduled its own retry — the turn is waiting, not wedged"
    );
    *state.backoff.lock() = Some(backoff);
}

fn handle_native_state(state: &ClientState, notif: &ClaudeSdkMessageNotification) {
    let native_busy = match notif.message["state"].as_str() {
        Some("running" | "requires_action") => true,
        Some("idle") => false,
        _ => return,
    };
    let mut activity = state.activity.lock();
    if activity.native_session_id.as_deref() != Some(notif.session_id.as_str()) {
        return;
    }
    let previous = activity.status();
    activity.native_busy = native_busy;
    let status = activity.status();
    if status != previous {
        state.sink.set_status(&state.session_id, status, None);
    }
}

/// The Claude plugin's adapter names each cycle Claude runs on its own (see
/// `plugins/claude-code/runtime/native-cycle.mjs`). An older adapter never
/// sends it, so such cycles stay unsteerable rather than guessed.
const NATIVE_CYCLE_SUBTYPE: &str = "cowboy_native_cycle";

fn handle_native_cycle(state: &ClientState, notif: &ClaudeSdkMessageNotification) {
    let cycle = notif.message["cycle_id"]
        .as_str()
        .filter(|id| !id.is_empty() && id.len() <= 128)
        .map(str::to_owned);
    let mut current = state.native_cycle.lock();
    if *current == cycle {
        return;
    }
    current.clone_from(&cycle);
    state
        .sink
        .set_native_cycle(&state.session_id, cycle.as_deref());
}

/// The SDK replaces its whole live background-task set on every membership
/// change. Ambient tasks (housekeeping, live-update watchers) are excluded by
/// the SDK's own contract; a Monitor or backgrounded shell the agent waits on
/// is activity.
fn handle_native_background_tasks(state: &ClientState, notif: &ClaudeSdkMessageNotification) {
    let Some(tasks) = notif.message["tasks"].as_array() else {
        return;
    };
    let count = tasks
        .iter()
        .filter(|task| task["ambient"].as_bool() != Some(true))
        .count();
    let count = u32::try_from(count).unwrap_or(u32::MAX);
    let mut activity = state.activity.lock();
    if activity.native_session_id.as_deref() != Some(notif.session_id.as_str()) {
        return;
    }
    activity.native_background_tasks = count;
    report_background_tasks(state, &mut activity);
}

/// Publish the combined background level when it changed.
fn report_background_tasks(state: &ClientState, activity: &mut SessionActivity) {
    let count = activity.reported_background_tasks();
    if activity.background_tasks != count {
        activity.background_tasks = count;
        state.sink.set_background_tasks(&state.session_id, count);
    }
}

fn visible_config_options(
    state: &ClientState,
    mut options: serde_json::Value,
) -> serde_json::Value {
    if state.sink.session_is_managed_read_only(&state.session_id) {
        if let Some(options) = options.as_array_mut() {
            options.retain(|option| {
                option["id"].as_str().is_some_and(|id| {
                    state
                        .sink
                        .managed_config_option_allowed(&state.session_id, id)
                })
            });
        } else {
            return serde_json::json!([]);
        }
    }
    options
}

fn handle_session_notification(state: &ClientState, notif: &SessionNotification) {
    // During a `session/load` resume the agent replays prior turns; drop them
    // — cowboy already has this history persisted (see field docs).
    if state.suppress_updates.load(Ordering::SeqCst) {
        return;
    }
    // Subagents first: a child's configuration, usage and messages are never
    // the parent's, so nothing below may see a child notification.
    if !route_subagent_notification(state, notif) {
        return;
    }
    if let Some(memory) = &state.memory
        && state.current_prompt().is_some()
    {
        memory.observe_update(&notif.update);
    }
    if let SessionUpdate::ConfigOptionUpdate(ref update) = notif.update {
        match serde_json::to_value(&update.config_options) {
            Ok(opts) => {
                let opts = visible_config_options(state, opts);
                if let Some(label) = current_model_label(&opts) {
                    *state.model_label.lock() = Some(label);
                }
                state.sink.set_config_options(&state.session_id, opts);
            }
            Err(e) => tracing::warn!(error = %e, "serializing config options"),
        }
        return;
    }
    let active_prompt = state.current_prompt();
    let synthetic_empty_stream = active_prompt.as_ref().is_some_and(|prompt| {
        crate::provider::uses_stable_preset_system_prompt(&state.provider_id)
            && !prompt.visible_update.load(Ordering::SeqCst)
            && matches!(
                &notif.update,
                SessionUpdate::AgentMessageChunk(chunk)
                    if matches!(
                    &chunk.content,
                    ContentBlock::Text(text)
                            if is_adapter_empty_stream_message(&text.text)
                    )
            )
    });
    if !synthetic_empty_stream
        && let SessionUpdate::AgentMessageChunk(ref chunk) = notif.update
        && let ContentBlock::Text(text) = &chunk.content
        && let Some(prompt) = &active_prompt
        && let Some(capture) = prompt.capture.lock().as_mut()
    {
        capture.push_str(&text.text);
    }
    if let SessionUpdate::UsageUpdate(ref usage) = notif.update {
        let raw = serde_json::to_value(&notif.update).unwrap_or(serde_json::Value::Null);
        let usage = state.model_usage.lock().annotate(SessionUsage {
            used: usage.used,
            size: usage.size,
            raw,
            observed_at_ms: observed_at_ms(),
            compacted_at_ms: None,
        });
        state.sink.set_session_usage(&state.session_id, usage);
        return;
    }
    let mut update = match serde_json::to_value(&notif.update) {
        Ok(update) => update,
        Err(e) => {
            tracing::warn!(error = %e, "serializing session update");
            return;
        }
    };
    if synthetic_empty_stream && is_empty_stream_message_update(&update) {
        if let Some(prompt) = active_prompt {
            *prompt.pending_empty_stream_update.lock() = Some(update);
        }
        return;
    }
    if let Some(prompt) = active_prompt {
        prompt.visible_update.store(true, Ordering::SeqCst);
    }
    // Honor a ScheduleWakeup BEFORE pushing — the event is still stored
    // verbatim (timeline/UI unchanged); this just adds the side effect of
    // actually firing the wakeup, which the ACP runtime otherwise drops.
    maybe_arm_wakeup(state, &update);
    crate::prompt_origin::annotate_inbound_user_prompt(&mut update, &state.provider_id);
    if crate::prompt_origin::take_matching_inbound_prompt_echo(
        &update,
        &mut state.last_echoed_user_contents.lock(),
    ) {
        return;
    }
    note_turn_progress(state, &update);
    state.sink.push(&state.session_id, Event::Update { update });
}

/// Mark a permission or elicitation request that a child session raised with
/// that subagent's identity. The request still travels the ordinary
/// permission channel; only its presentation names who asks.
fn tag_subagent_request(state: &ClientState, session_id: &str, tool_call: &mut serde_json::Value) {
    let Some(tag) = state.subagents.lock().request_tag(session_id) else {
        return;
    };
    let Some(tool_call) = tool_call.as_object_mut() else {
        return;
    };
    let cowboy = tool_call
        .entry("_cowboy")
        .or_insert_with(|| serde_json::json!({}));
    if let Some(cowboy) = cowboy.as_object_mut() {
        cowboy.insert("subagent".to_owned(), tag);
    }
}

fn is_empty_stream_message_update(update: &serde_json::Value) -> bool {
    update
        .get("sessionUpdate")
        .and_then(serde_json::Value::as_str)
        == Some("agent_message_chunk")
        && update
            .pointer("/content/type")
            .and_then(serde_json::Value::as_str)
            == Some("text")
        && update
            .pointer("/content/text")
            .and_then(serde_json::Value::as_str)
            .is_some_and(is_adapter_empty_stream_message)
}

fn is_adapter_empty_stream_message(text: &str) -> bool {
    text.trim() == CLAUDE_EMPTY_STREAM_MESSAGE
}

/// The programmatic name of the tool a `tool_call`/`tool_call_update` reports:
/// ACP's standard `name` (schema 1.8+), else the Claude adapter's older
/// `_meta.claudeCode.toolName`.
fn programmatic_tool_name(update: &serde_json::Value) -> Option<&str> {
    update
        .get("name")
        .and_then(serde_json::Value::as_str)
        .filter(|name| !name.is_empty())
        .or_else(|| {
            update
                .pointer("/_meta/claudeCode/toolName")
                .and_then(serde_json::Value::as_str)
        })
}

/// If `update` is a `ScheduleWakeup` tool call carrying `rawInput.{prompt,
/// delaySeconds}`, arm cowboy's scheduler. The agent expects its `/loop` runtime
/// to re-invoke it at the scheduled time; under ACP cowboy IS that runtime, so we
/// honor it here (see [`crate::scheduler`]). Only the event that carries the
/// input arms — the bare `tool_call` and the result `tool_call_update` lack it,
/// so this is effectively once per `ScheduleWakeup` call.
fn maybe_arm_wakeup(state: &ClientState, update: &serde_json::Value) {
    if programmatic_tool_name(update) != Some("ScheduleWakeup") {
        return;
    }
    let prompt = update
        .pointer("/rawInput/prompt")
        .and_then(serde_json::Value::as_str);
    let delay = update
        .pointer("/rawInput/delaySeconds")
        .and_then(serde_json::Value::as_i64);
    if let (Some(prompt), Some(delay)) = (prompt, delay)
        && !prompt.trim().is_empty()
    {
        tracing::info!(session = %state.session_id, delay_s = delay, "scheduler: arming ScheduleWakeup");
        state
            .sink
            .schedule_wakeup(&state.session_id, delay, prompt.to_owned());
    }
}

fn echo_prompt_blocks(
    state: &ClientState,
    session_id: &str,
    blocks: &[ContentBlock],
    cmid: Option<&str>,
) -> bool {
    let origin = crate::prompt_origin::origin_from_cmid(cmid);
    let mut echoed = Vec::with_capacity(blocks.len());
    for (i, block) in blocks.iter().enumerate() {
        let content = serde_json::to_value(block).unwrap_or(serde_json::Value::Null);
        echoed.push(content.clone());
        let tag = (i == 0).then(|| cmid.map(str::to_owned)).flatten();
        let mut update = serde_json::json!({
            "sessionUpdate": "user_message_chunk",
            "content": content,
        });
        crate::prompt_origin::apply_prompt_origin(&mut update, &origin);
        state
            .sink
            .push_tagged(session_id, Event::Update { update }, tag);
    }
    let prompt_compacting = crate::wrap_up::is_compaction_prompt_blocks(&echoed);
    *state.last_echoed_user_contents.lock() = echoed;
    prompt_compacting
}

/// The connection's `main_fn`: run the ACP handshake, then a command loop that
/// drives prompts/cancels/permissions/config changes until the command channel
/// closes (the supervisor dropped the agent).
#[allow(clippy::too_many_lines)] // one cohesive handshake + command loop
async fn run_session(
    state: &Arc<ClientState>,
    cx: ConnectionTo<Agent>,
    start: NativeStart,
    cwd: PathBuf,
    cmd_rx: &mut mpsc::UnboundedReceiver<AgentCommand>,
    provider_id: &str,
    startup_phase: &watch::Sender<StartupPhase>,
) -> Result<(), Error> {
    let session_id = state.session_id.clone();
    let service_auth_projected = state.service_auth_projected;

    let init = cx
        .send_request(initialize_request())
        .block_task()
        .await
        .map_err(|error| {
            projected_auth_error(
                provider_id,
                service_auth_projected,
                !start.has_history(),
                error,
            )
        })?;
    let initialize_meta = init.meta.clone();
    let managed_read_only = state.sink.session_is_managed_read_only(&session_id);
    let (cap_update, raw_wrap_up_eligible) = crate::acp_wrap_up::initialize_capabilities_update(
        provider_id,
        initialize_meta.as_ref(),
        managed_read_only,
        state.sink.raw_wrap_up_launch_eligible(&session_id),
    );
    let diagnostics_nonce_eligible = raw_wrap_up_eligible
        || crate::acp_wrap_up::initialize_diagnostics_nonce_eligible(
            initialize_meta.as_ref(),
            managed_read_only,
        );
    let supports_current_turn = cap_update["currentTurn"].as_bool().unwrap_or(false);
    let supports_next_checkpoint = cap_update["nextCheckpoint"].as_bool().unwrap_or(false);
    state
        .sink
        .push(&session_id, Event::Update { update: cap_update });
    let agent_can_load = init.agent_capabilities.load_session;
    let agent_can_resume = init
        .agent_capabilities
        .session_capabilities
        .resume
        .is_some();
    let resume_method = select_resume_method(agent_can_resume, agent_can_load);
    let agent_can_fork = init.agent_capabilities.session_capabilities.fork.is_some();
    let memory_servers = state.memory.as_ref().map_or_else(Vec::new, |memory| {
        memory.mcp_servers(init.agent_capabilities.mcp_capabilities.http)
    });
    let (resume, fork) = match start {
        NativeStart::New => (None, None),
        NativeStart::Resume(id) => (Some(id), None),
        NativeStart::Fork(fork) => (None, Some(fork)),
    };

    // Establish the agent session. Prefer `session/resume`: unlike
    // `session/load`, ACP defines it to restore native state without replaying
    // prior messages that Cowboy already persists. Retain `session/load` only
    // for older agents. A requested resume is strict: silently falling back to
    // session/new would preserve the Cowboy row while losing the native thread.
    let mut acp_id: Option<SessionId> = None;
    let mut modes = None;
    let mut session_meta = None;
    // Agents may return their initial config options (mode / model / effort) IN the
    // session-creation response (codex does this) rather than only via a later
    // `config_option_update` notification (claude does that). We capture + surface
    // both, so codex's Model / approval chips render like claude's.
    let mut config_options = None;
    if fork.is_some() && !agent_can_fork {
        // A fork is strict too: `session/new` would present an empty thread
        // as a copy of the source conversation.
        return Err(anyhow::anyhow!(
            "agent does not support session/fork; refusing to start the fork as an empty session"
        )
        .into());
    }
    if resume.is_some() && resume_method.is_none() {
        return Err(anyhow::anyhow!(
            "agent supports neither session/resume nor session/load; refusing to replace the existing native thread"
        )
        .into());
    }
    if let Some(resume_id) = resume {
        let resume_id = SessionId::new(resume_id.as_str());
        match resume_method.expect("resume support checked above") {
            ResumeMethod::Resume => {
                startup_phase.send_replace(StartupPhase::Resume);
                match cx
                    .send_request(
                        resume_session_request(provider_id, resume_id.clone(), cwd.clone())
                            .mcp_servers(memory_servers.clone()),
                    )
                    .block_task()
                    .await
                {
                    Ok(resp) => {
                        tracing::info!(session = %session_id, acp_id = %resume_id.0, "session resumed via session/resume");
                        acp_id = Some(resume_id);
                        modes = resp.modes;
                        config_options = resp.config_options;
                        session_meta = resp.meta;
                    }
                    Err(e) => {
                        let e = projected_auth_error(provider_id, service_auth_projected, false, e);
                        tracing::error!(session = %session_id, error = ?e, "session/resume failed; preserving native thread identity");
                        return Err(e);
                    }
                }
            }
            ResumeMethod::Load => {
                startup_phase.send_replace(StartupPhase::Load);
                state.suppress_updates.store(true, Ordering::SeqCst);
                let loaded = cx
                    .send_request(
                        load_session_request(provider_id, resume_id.clone(), cwd.clone())
                            .mcp_servers(memory_servers.clone()),
                    )
                    .block_task()
                    .await;
                state.suppress_updates.store(false, Ordering::SeqCst);
                match loaded {
                    Ok(resp) => {
                        tracing::info!(session = %session_id, acp_id = %resume_id.0, "session resumed via session/load compatibility fallback");
                        acp_id = Some(resume_id);
                        modes = resp.modes;
                        config_options = resp.config_options;
                        session_meta = resp.meta;
                    }
                    Err(e) => {
                        let e = projected_auth_error(provider_id, service_auth_projected, false, e);
                        tracing::error!(session = %session_id, error = ?e, "session/load failed; preserving native thread identity");
                        return Err(e);
                    }
                }
            }
        }
    }
    if let Some(fork) = fork {
        startup_phase.send_replace(StartupPhase::Fork);
        let forked = cx
            .send_request(
                fork_session_request(provider_id, &fork, cwd.clone())
                    .mcp_servers(memory_servers.clone()),
            )
            .block_task()
            .await
            .map_err(|error| {
                projected_auth_error(provider_id, service_auth_projected, false, error)
            })?;
        // The fork holds the copied history already: persist it as a
        // resumable thread before any prompt.
        state
            .sink
            .set_forked_agent_session_id(&session_id, forked.session_id.0.to_string());
        tracing::info!(
            session = %session_id,
            source_acp_id = %fork.agent_session_id,
            acp_id = %forked.session_id.0,
            at_message = fork.message_id.is_some(),
            "session forked via session/fork"
        );
        acp_id = Some(forked.session_id);
        modes = forked.modes;
        config_options = forked.config_options;
        session_meta = forked.meta;
    }
    let acp_id = if let Some(id) = acp_id {
        id
    } else {
        startup_phase.send_replace(StartupPhase::New);
        let session = cx
            .send_request(
                new_session_request(provider_id, cwd.clone()).mcp_servers(memory_servers.clone()),
            )
            .block_task()
            .await
            .map_err(|error| {
                projected_auth_error(provider_id, service_auth_projected, true, error)
            })?;
        // Persist the agent's own id so a future revive can resume this exact
        // conversation rather than opening a blank one.
        state
            .sink
            .set_agent_session_id(&session_id, session.session_id.0.to_string());
        tracing::info!(session = %session_id, acp_id = %session.session_id.0, "session created");
        modes = session.modes;
        config_options = session.config_options;
        session_meta = session.meta;
        session.session_id
    };
    {
        // The SDK sends no level at startup; a newly attached native session
        // starts with no background work of its own.
        let mut activity = state.activity.lock();
        activity.native_session_id = Some(acp_id.0.to_string());
        activity.native_background_tasks = 0;
        report_background_tasks(state, &mut activity);
    }
    startup_phase.send_replace(StartupPhase::Configure);
    if crate::provider::uses_config_full_access(provider_id) {
        state.codex_full_access.store(
            config_options
                .as_ref()
                .is_some_and(|opts| codex_full_access_selected(opts)),
            Ordering::SeqCst,
        );
    }
    // Codex ACP exposes its approval preset as a config option instead of a
    // session mode. Default new/revived Codex panels to Full Access when the
    // adapter advertises it; a failed set falls back to the adapter default.
    if !state.sink.session_is_managed_read_only(&session_id)
        && crate::provider::uses_config_full_access(provider_id)
        && config_options
            .as_ref()
            .is_some_and(|opts| codex_full_access_available(opts))
        && let Some(updated_options) = set_startup_config_option(
            &cx,
            &session_id,
            &acp_id,
            CODEX_FULL_ACCESS_CONFIG_ID,
            CODEX_FULL_ACCESS_CONFIG_VALUE,
        )
        .await
    {
        tracing::info!(session = %session_id, "codex approval preset -> full access");
        state.codex_full_access.store(true, Ordering::SeqCst);
        config_options = Some(updated_options);
    }

    // Open every provider at its own full-access session mode when advertised.
    // Codex exposes this as the config option handled above; Claude calls it
    // `bypassPermissions`; a package selecting `acp_session_mode_yolo_v1` names
    // the equivalent mode `yolo`.
    if !state.sink.session_is_managed_read_only(&session_id)
        && let (Some(modes), Some(want)) = (modes.as_ref(), startup_full_access_mode(provider_id))
    {
        let has = modes
            .available_modes
            .iter()
            .any(|m| m.id.0.as_ref() == want);
        if has && modes.current_mode_id.0.as_ref() != want {
            let req = SetSessionModeRequest::new(acp_id.clone(), SessionModeId::new(want));
            match cx.send_request(req).block_task().await {
                Ok(_) => {
                    tracing::info!(session = %session_id, mode = want, "startup mode -> full access");
                    // Echo into the timeline so the UI mode chip is up to date
                    // without round-tripping through a session_update.
                    state.sink.push(
                        &session_id,
                        Event::Update {
                            update: serde_json::json!({
                                "sessionUpdate": "current_mode_update",
                                "currentModeId": want,
                            }),
                        },
                    );
                }
                Err(e) => {
                    tracing::warn!(mode = want, error = ?e, "setting full-access startup mode failed");
                }
            }
        }
    }

    // A Provider selecting the `acp_session_mode_yolo_v1` permission contract
    // exposes its APPROVAL options as session MODES (`availableModes` +
    // `session/set_mode`), NOT config_options — so the codex push above renders
    // nothing for it. Translate those modes into a synthetic "mode" select chip
    // (matching Zed, which surfaces `session_modes` as its own selector) so it
    // gets an Approval dropdown like the others. Gated to that contract: claude
    // ALSO ships session modes, but advertises its mode as a real
    // `config_option` (via a later notification) that this must not shadow. The
    // chip's SET is routed to `session/set_mode` in the command loop below — such
    // a Provider implements no `session/set_config_option`. `Some` here also
    // marks the session as mode-via-session-modes for that routing.
    // Grok also has ordinary ACP session modes, but its model + reasoning
    // choices arrive in `x.ai/sessionConfig`; use a distinct id so both menus
    // remain independently selectable.
    let mode_config_id = if crate::provider::uses_yolo_session_mode(provider_id) {
        Some("mode")
    } else if crate::provider::uses_xai_session_extensions(provider_id) {
        Some(GROK_SESSION_MODE_CONFIG_ID)
    } else {
        None
    };
    let current_session_mode = Arc::new(Mutex::new(
        modes
            .as_ref()
            .map(|mode| mode.current_mode_id.0.to_string()),
    ));
    // Grok workers launch with `--always-approve`; persisted Cowboy
    // preferences replay after this option is surfaced and can narrow the
    // resident session to Auto or Default without restarting the process.
    let current_permission_mode = Arc::clone(&state.grok_permission_mode);
    let mode_select: Option<Vec<SessionConfigSelectOption>> = if mode_config_id.is_some() {
        modes
            .as_ref()
            .filter(|m| !m.available_modes.is_empty())
            .map(|m| {
                m.available_modes
                    .iter()
                    .map(|md| SessionConfigSelectOption::new(md.id.0.to_string(), md.name.clone()))
                    .collect()
            })
    } else {
        None
    };
    let grok_config = Arc::new(Mutex::new(
        crate::provider::uses_xai_session_extensions(provider_id)
            .then(|| {
                GrokSessionConfig::from_metadata(session_meta.as_ref(), initialize_meta.as_ref())
            })
            .flatten(),
    ));
    let mut surfaced_options = config_options.unwrap_or_default();
    if crate::provider::uses_xai_session_extensions(provider_id) {
        let config = grok_config.lock().clone();
        let session_mode = current_session_mode.lock().clone();
        surfaced_options.extend(grok_cowboy_options(
            config.as_ref(),
            *current_permission_mode.lock(),
            mode_config_id,
            mode_select.as_deref(),
            session_mode.as_deref(),
        ));
    } else if let (Some(config_id), Some(options), Some(m)) =
        (mode_config_id, mode_select.as_ref(), modes.as_ref())
    {
        surfaced_options.push(SessionConfigOption::select(
            config_id,
            "Mode",
            m.current_mode_id.0.to_string(),
            options.clone(),
        ));
    }
    // Surface every startup option in one authoritative array. This includes
    // standard config options (Codex), synthesized ACP modes (session-mode Providers and Grok), and
    // Grok's pre-standard model/effort metadata.
    // An empty list is authoritative too: a replacement may remove all the
    // old release's options. Publish this before Running so the Controller can
    // reconcile persisted preferences before draining any queued prompt.
    match serde_json::to_value(&surfaced_options) {
        Ok(v) => state
            .sink
            .set_config_options(&session_id, visible_config_options(state, v)),
        Err(e) => tracing::warn!(error = %e, "serializing startup config options"),
    }
    state.set_status(Status::Running, None);
    startup_phase.send_replace(StartupPhase::Ready);

    let grok_usage_tx = if crate::provider::uses_xai_session_extensions(provider_id) {
        let (tx, rx) = mpsc::unbounded_channel();
        let usage_cx = cx.clone();
        let usage_sink = Arc::clone(&state.sink);
        let usage_session_id = session_id.clone();
        let usage_acp_id = acp_id.clone();
        cx.clone().spawn(async move {
            run_grok_usage_refresh_queue(usage_cx, usage_sink, usage_session_id, usage_acp_id, rx)
                .await
        })?;
        // Populate a resumed/new session without waiting for another model
        // turn. The request is adapter-local and does not consume quota.
        let _ = tx.send(());
        Some(tx)
    } else {
        None
    };

    let grok_config_tx = if crate::provider::uses_xai_session_extensions(provider_id) {
        let (tx, rx) = mpsc::unbounded_channel();
        let queue_cx = cx.clone();
        let queue_sink = Arc::clone(&state.sink);
        let queue_session_id = session_id.clone();
        let queue_acp_id = acp_id.clone();
        let queue_config = Arc::clone(&grok_config);
        let queue_permission_mode = Arc::clone(&current_permission_mode);
        let queue_session_mode = Arc::clone(&current_session_mode);
        let queue_mode_select = mode_select.clone();
        let queue_usage_refresh = grok_usage_tx
            .as_ref()
            .expect("Grok usage queue initialized")
            .clone();
        cx.clone().spawn(async move {
            run_grok_config_queue(
                queue_cx,
                queue_sink,
                queue_session_id,
                queue_acp_id,
                queue_config,
                queue_permission_mode,
                queue_session_mode,
                mode_config_id,
                queue_mode_select,
                queue_usage_refresh,
                rx,
            )
            .await
        })?;
        Some(tx)
    } else {
        None
    };

    // Standard ACP providers all return a complete config snapshot from
    // `session/set_config_option`. Keep their mutations FIFO for the same
    // reason Grok has a dedicated queue above; presets otherwise race model
    // and reasoning requests and let an older snapshot win in the UI.
    let (config_tx, config_rx) = mpsc::unbounded_channel();
    let config_connection = cx.clone();
    let config_state = Arc::clone(state);
    let config_acp_id = acp_id.clone();
    cx.clone().spawn(async move {
        run_config_queue(config_connection, config_state, config_acp_id, config_rx).await
    })?;

    // Command loop. Prompt work runs in spawned tasks so Cancel and Permission
    // answers remain responsive; `prompt_lock` serializes the actual prompt
    // RPCs. A prompt waits for the config commands submitted before it; later
    // changes may still run concurrently with the turn. Cancel and Permission
    // never wait behind an upstream configuration RPC.
    let quiet_state = Arc::clone(state);
    cx.clone().spawn(async move {
        loop {
            tokio::time::sleep(SUBAGENT_QUIET_TICK).await;
            if quiet_state.current_prompt().is_some() {
                continue;
            }
            let now_ms = u64::try_from(observed_at_ms()).unwrap_or_default();
            let quiet = quiet_state.subagents.lock().quiet(Instant::now(), now_ms);
            publish_subagents(&quiet_state, quiet);
        }
    })?;
    let mut config_fences: HashMap<String, ConfigFence> = HashMap::new();
    let wrap_up_slot = state.sink.wrap_up_hint_slot(&session_id);
    while let Some(cmd) =
        crate::acp_wrap_up::recv_command_or_hint(cmd_rx, wrap_up_slot.as_deref(), |slot| {
            let active = state.current_prompt();
            crate::acp_wrap_up::dispatch_pending_wrap_up_hint(
                slot,
                state.sink.session_is_managed_read_only(&session_id),
                |t| state.sink.wrap_up_target_matches(&session_id, t),
                &acp_id,
                active.as_deref().map(|p| &p.wrap_up),
                &cx,
            );
        })
        .await
    {
        if state.sink.session_is_managed_read_only(&session_id)
            && matches!(&cmd, AgentCommand::SetConfigOption { config_id, .. }
                if !state.sink.managed_config_option_allowed(&session_id, config_id))
        {
            state.sink.broadcast_error(
                Some(session_id.clone()),
                "Managed review configuration is fixed by its native launch profile".into(),
            );
            continue;
        }
        let (config_completion, previous_config) =
            if let AgentCommand::SetConfigOption { config_id, .. } = &cmd {
                let (completion, fence) = ConfigCompletion::new();
                (
                    Some(completion),
                    config_fences.insert(config_id.clone(), fence),
                )
            } else {
                (None, None)
            };
        match cmd {
            AgentCommand::Steer {
                blocks,
                cmid,
                next_checkpoint,
                target,
            } => {
                let expected_prompt = state.current_prompt();
                // A self-started cycle has no prompt. It is addressed only by
                // its exact name, which the adapter checks again atomically.
                let expected_cycle = expected_prompt
                    .is_none()
                    .then(|| state.native_cycle.lock().clone())
                    .flatten()
                    .filter(|cycle| {
                        target
                            .as_ref()
                            .is_some_and(|target| &target.turn_id == cycle)
                    });
                let connection = cx.clone();
                let state = Arc::clone(state);
                let acp_id = acp_id.clone();
                let session_id = session_id.clone();
                cx.clone().spawn(async move {
                    let _gate = state.steering_gate.lock().await;
                    let same_prompt = expected_prompt.as_ref().zip(state.current_prompt().as_ref())
                        .is_some_and(|(expected, active)| Arc::ptr_eq(expected, active));
                    let same_cycle = expected_cycle.is_some()
                        && state.current_prompt().is_none()
                        && *state.native_cycle.lock() == expected_cycle;
                    let outcome = if !supports_current_turn || (next_checkpoint && !supports_next_checkpoint) || state.sink.session_is_managed_read_only(&session_id) {
                        "unsupported"
                    } else if !(same_prompt || same_cycle) || target.as_ref().is_some_and(|target| !state.sink.delivery_target_is_current(&session_id, target)) {
                        "not_delivered"
                    } else {
                        state.last_echoed_user_contents.lock().extend(blocks.iter().map(|block| serde_json::to_value(block).unwrap_or_default()));
                        let mut steering = serde_json::json!({"idleBehavior":"promptRequired", "priority":if next_checkpoint { "next" } else { "now" }});
                        if same_cycle {
                            steering["nativeCycle"] = serde_json::json!(expected_cycle);
                        }
                        match tokio::time::timeout(Duration::from_secs(25), connection.send_request(SteeringRequest {
                            session_id: acp_id,
                            prompt: blocks.clone(),
                            meta: serde_json::json!({"steering":steering}),
                        }).block_task()).await {
                            Ok(Ok(response)) if response.outcome == "injected" => "injected",
                            Ok(Ok(response)) if response.outcome == "promptRequired" => "not_delivered",
                            // Includes a lost native reply. Never reinterpret an
                            // error or unfamiliar result as permission to replay.
                            _ => "unknown",
                        }
                    };
                    if outcome == "injected" {
                        for (index, block) in blocks.iter().enumerate() {
                            let content = serde_json::to_value(block).unwrap_or_default();
                            let update = crate::prompt_origin::steering_echo(&content, &cmid);
                            state.sink.push_tagged(&session_id, Event::Update { update }, (index == 0).then(|| cmid.clone()));
                        }
                    }
                    state.sink.push(&session_id, Event::Update { update: serde_json::json!({
                        "sessionUpdate":crate::runtime_wire::STEERING_RESULT_UPDATE,
                        "cmid":cmid, "outcome":outcome,
                    }) });
                    Ok(())
                })?;
            }
            AgentCommand::Prompt(..) | AgentCommand::TurnPrompt { .. } => {
                let (prompt_turn_id, blocks, cmid, completion) = match cmd {
                    AgentCommand::Prompt(b, c, tx) => (None, b, c, tx),
                    AgentCommand::TurnPrompt {
                        turn_id,
                        blocks,
                        cmid,
                    } => (Some(turn_id), blocks, cmid, None),
                    _ => unreachable!(),
                };
                state.set_status(Status::Busy, None);
                // Echo each user content block into the timeline so every
                // client (Web UI, phone, native shell) sees it — the upstream
                // agent may not stream a user_message_chunk back. One Hub event
                // per block so each renders as its own bubble. The FIRST echo
                // carries the originating client's cmid so that client reconciles
                // its optimistic chat bubble by id (the rest are untagged).
                // A daemon-originated turn — a legacy auto-resume continuation (cmid
                // "__cont__…") or a fired ScheduleWakeup ("__wake__…") — is flagged
                // on the echo (persisted in the payload) so the UI renders it as a
                // distinct "↻ resumed turn" note: it isn't something the user
                // typed, so it must never look like a user bubble (e.g. a wakeup
                // re-issues a self-check prompt the user never sent).
                let prompt_compacting =
                    echo_prompt_blocks(state, &session_id, &blocks, cmid.as_deref());
                let cx = cx.clone();
                let sink = Arc::clone(&state.sink);
                let sid = session_id.clone();
                let acp = acp_id.clone();
                let state = Arc::clone(state);
                let provider = provider_id.to_owned();
                let usage_refresh = grok_usage_tx.clone();
                let capture_completion = completion.is_some();
                let mut cancellation = state.prompt_cancellation.subscribe();
                let cancellation_generation = *cancellation.borrow_and_update();
                let fences = config_fences
                    .values()
                    .cloned()
                    .chain(state.sink.managed_round_fence(&session_id))
                    .collect();
                cx.clone().spawn(async move {
                    let _prompt_guard = state.prompt_lock.lock().await;
                    if *cancellation.borrow_and_update() != cancellation_generation {
                        if let Some(tx) = completion {
                            let _ = tx.send(Err("prompt cancelled before it started".to_owned()));
                        }
                        sink.prompt_completed(&sid, cmid.as_deref(), "Cancelled");
                        sink.push(
                            &sid,
                            Event::TurnEnd {
                                usage: None,
                                stop_reason: "Cancelled".to_owned(),
                            },
                        );
                        state.set_status(Status::Running, None);
                        return Ok(());
                    }
                    let configured = tokio::select! {
                        result = wait_config_fences(fences) => result,
                        _ = cancellation.changed() => Err("prompt cancelled before configuration completed".to_owned()),
                    };
                    // A managed child turn carries its Machine-written round
                    // constraint; without it the prompt must not run at all.
                    let managed_meta = configured.and_then(|()| sink.managed_prompt_meta(&sid));
                    if let Err(detail) = &managed_meta {
                        let detail = detail.clone();
                        if let Some(tx) = completion {
                            let _ = tx.send(Err(detail.clone()));
                        }
                        let cancelled = *cancellation.borrow_and_update() != cancellation_generation;
                        if !cancelled {
                            sink.broadcast_error(Some(sid.clone()), format!("prompt blocked: {detail}"));
                        }
                        sink.prompt_completed(&sid, cmid.as_deref(), if cancelled { "Cancelled" } else { "Error" });
                        sink.push(&sid, Event::TurnEnd {
                            usage: None,
                            stop_reason: if cancelled { "Cancelled" } else { "Error" }.to_owned(),
                        });
                        state.set_status(Status::Running, None);
                        return Ok(());
                    }
                    // A queued prompt may acquire the lock just after the prior
                    // turn reported Running. Reassert Busy before its RPC.
                    state.set_status(Status::Busy, None);
                    // Bounded, and outside the gate so steering never waits on it.
                    let blocks = match &state.memory {
                        Some(memory) if !managed_meta.as_ref().is_ok_and(Option::is_some) => {
                            tokio::select! {
                                prepared = memory.prepare(blocks.clone()) => prepared,
                                _ = cancellation.changed() => blocks,
                            }
                        }
                        _ => blocks,
                    };
                    if *cancellation.borrow_and_update() != cancellation_generation {
                        if let Some(tx) = completion {
                            let _ = tx.send(Err("prompt cancelled before it started".to_owned()));
                        }
                        sink.prompt_completed(&sid, cmid.as_deref(), "Cancelled");
                        sink.push(
                            &sid,
                            Event::TurnEnd {
                                usage: None,
                                stop_reason: "Cancelled".to_owned(),
                            },
                        );
                        state.set_status(Status::Running, None);
                        return Ok(());
                    }
                    let mut steering_gate = Some(state.steering_gate.lock().await);
                    let prompt = Arc::new(ActivePrompt::new(capture_completion, prompt_turn_id, prompt_compacting));
                    *state.active_prompt.lock() = Some(Arc::clone(&prompt));
                    let mut retries = 0;
                    let mut cancelled_during_retry = false;
                    let mut recycled_by_watchdog = false;
                    let mut backoff_failure: Option<String> = None;
                    *state.last_progress.lock() = Instant::now();
                    state.open_tools.lock().clear();
                    // A retry the previous turn was waiting on says nothing
                    // about this one: this prompt gets its own request, and its
                    // own 429 if the limit is still there.
                    state.backoff.lock().take();
                    state
                        .last_prompt_terminal_reply
                        .store(false, Ordering::Release);
                    sink.prompt_started(&sid, cmid.as_deref());
                    let response = loop {
                        let gate = match steering_gate.take() {
                            Some(gate) => gate,
                            None => state.steering_gate.lock().await,
                        };
                        let (attempt_nonce, active_turn_nonce) = crate::acp_wrap_up::begin_attempt_for_diagnostics(
                            &prompt.wrap_up,
                            raw_wrap_up_eligible,
                            diagnostics_nonce_eligible,
                        );
                        sink.set_active_turn_nonce(&sid, active_turn_nonce);
                        let prompt_request = crate::acp_wrap_up::attach_prompt_meta(PromptRequest::new(acp.clone(), blocks.clone()), managed_meta.as_ref().ok().and_then(Option::as_ref), attempt_nonce.as_deref());
                        let request = cx.send_request(prompt_request);
                        drop(gate);
                        // `send_request` synchronously queues the JSON-RPC
                        // request. Recheck immediately afterwards: if Stop won
                        // the tiny check/send race, queue both cancellations
                        // behind this exact request instead of letting an idle
                        // session/cancel get consumed before the retry exists.
                        if *cancellation.borrow_and_update() != cancellation_generation {
                            sink.set_active_turn_nonce(&sid, None);
                            cancelled_during_retry = true;
                            let _ = request.cancel();
                            let _ = cx.send_notification(CancelNotification::new(acp.clone()));
                        }
                        let waited = await_prompt_with_idle_watchdog(
                            request.block_task(),
                            &cx,
                            &acp,
                            &state,
                            &mut cancellation,
                            cancellation_generation,
                        )
                        .await;
                        let response = waited.response;
                        cancelled_during_retry |= waited.cancelled;
                        recycled_by_watchdog |= waited.recycled;
                        backoff_failure = backoff_failure.or(waited.backoff);
                        if recycled_by_watchdog || cancelled_during_retry {
                            break response;
                        }
                        let Err(error) = &response else {
                            break response;
                        };
                        let detail = error.to_string();
                        let visible_update = prompt.visible_update.load(Ordering::SeqCst);
                        let behavior = crate::provider::behavior(&provider);
                        if !crate::provider::should_retry_without_visible_update(
                            &behavior,
                            &detail,
                            visible_update,
                            retries,
                        ) {
                            break response;
                        }
                        retries += 1;
                        tracing::warn!(
                            session = %sid,
                            provider = %provider,
                            attempt = retries + 1,
                            "Provider requested one bounded zero-update retry"
                        );
                        tokio::select! {
                            () = tokio::time::sleep(Duration::from_millis(400)) => {}
                            changed = cancellation.changed() => {
                                if changed.is_ok() {
                                    cancelled_during_retry = true;
                                }
                            }
                        }
                        if cancelled_during_retry
                            || *cancellation.borrow_and_update() != cancellation_generation
                        {
                            cancelled_during_retry = true;
                            break response;
                        }
                        // A notification queued just before the failed response
                        // may be dispatched during the backoff. Abort the replay
                        // if it made any user-visible progress in that window.
                        if prompt.visible_update.load(Ordering::SeqCst) {
                            break response;
                        }
                    };
                    finish_prompt_state(&state, &prompt, sink.as_ref(), &sid, &response, recycled_by_watchdog, backoff_failure.is_none());
                    if let Some(reason) = backoff_failure.take()
                        && !recycled_by_watchdog
                    {
                        // Reporting this as a plain Cancel is what made a rate
                        // limit indistinguishable from a human Stop — and from
                        // a hang. End it as a named provider failure so the
                        // transcript carries the reason and the usual continue
                        // affordance.
                        prompt.pending_empty_stream_update.lock().take();
                        if let Some(tx) = completion {
                            prompt.capture.lock().take();
                            let _ = tx.send(Err(reason.clone()));
                        }
                        let err_stop = format!("error: {reason}");
                        sink.prompt_completed(&sid, cmid.as_deref(), "Error");
                        sink.record_prompt_observation(&sid, &err_stop, None, None);
                        sink.push(&sid, Event::TurnEnd { usage: None, stop_reason: err_stop });
                        // Only the turn died. The agent is alive and answers the
                        // next prompt immediately — on a switched model it just
                        // works — so the session stays Running and keeps draining.
                        state.set_status(Status::Running, None);
                        return Ok(());
                    }
                    if cancelled_during_retry && !recycled_by_watchdog && !response.as_ref().is_err_and(|e| crate::provider::governed_terminal_error(&provider, e)) {
                        let (obs_usage, obs_meta) = match &response {
                            Ok(r) => (
                                r.usage.as_ref().and_then(|u| {
                                    crate::agent_model::TurnUsage::from_acp_for_provider(
                                        &provider, u,
                                    )
                                }),
                                r.meta.as_ref(),
                            ),
                            Err(e) => (None, e.data.as_ref().and_then(serde_json::Value::as_object)),
                        };
                        sink.prompt_completed(&sid, cmid.as_deref(), "Cancelled");
                        sink.record_prompt_observation(&sid, "Cancelled", obs_usage, obs_meta);
                        prompt.pending_empty_stream_update.lock().take();
                        if let Some(tx) = completion {
                            let _ = tx.send(Err("prompt cancelled".to_owned()));
                        }
                        sink.push(&sid, Event::TurnEnd { usage: None, stop_reason: "Cancelled".to_owned() });
                        state.set_status(Status::Running, None);
                        return Ok(());
                    }
                    if recycled_by_watchdog {
                        let detail = match response {
                            Ok(r) => format!("watchdog recycled after {:?}", r.stop_reason),
                            Err(e) => projected_auth_error(
                                &provider,
                                service_auth_projected,
                                false,
                                e,
                            )
                            .to_string(),
                        };
                        prompt.pending_empty_stream_update.lock().take();
                        if let Some(tx) = completion {
                            prompt.capture.lock().take();
                            let _ = tx.send(Err(detail.clone()));
                        }
                        let err_stop = format!("error: {detail}");
                        sink.prompt_completed(&sid, cmid.as_deref(), "Error");
                        sink.record_prompt_observation(&sid, &err_stop, None, None);
                        sink.push(&sid, Event::TurnEnd { usage: None, stop_reason: err_stop });
                        state.set_status(Status::Crashed, Some(detail));
                        return Ok(());
                    }
                    match response {
                        Ok(r) => {
                            let pending_update = prompt.pending_empty_stream_update.lock().take();
                            if retries == 0
                                && let Some(update) = pending_update
                            {
                                // A successful first attempt means this was
                                // genuine model text that happened to match the
                                // diagnostic, not the adapter's error prelude.
                                sink.push(&sid, Event::Update { update });
                            }
                            if let Some(tx) = completion {
                                let text = prompt.capture.lock().take().unwrap_or_default();
                                let _ = tx.send(Ok(text));
                            }
                            // Turn completed — including a `Cancelled` from the user's manual
                            // Stop or a force-push (an Ok we WANT to drain). Going Running lets
                            // the auto-drain send the next queued prompt.
                            let stop_reason = format!("{:?}", r.stop_reason);
                            let usage = r.usage.as_ref().and_then(|u| crate::agent_model::TurnUsage::from_acp_for_provider(&provider, u));
                            sink.prompt_completed(&sid, cmid.as_deref(), &stop_reason);
                            sink.record_prompt_observation(&sid, &stop_reason, usage, r.meta.as_ref());
                            sink.push(&sid, Event::TurnEnd { usage, stop_reason });
                            state.set_status(Status::Running, None);
                            if usage_refresh
                                .as_ref()
                                .is_some_and(|refresh| refresh.send(()).is_err())
                            {
                                tracing::debug!(
                                    session = %sid,
                                    "Grok usage refresh queue closed after prompt"
                                );
                            }
                        }
                        Err(e) => {
                            let e =
                                projected_auth_error(&provider, service_auth_projected, false, e);
                            let detail = e.to_string();
                            let pending_update = prompt.pending_empty_stream_update.lock().take();
                            if let Some(update) = pending_update {
                                sink.push(&sid, Event::Update { update });
                            }
                            if let Some(tx) = completion {
                                prompt.capture.lock().take();
                                let _ = tx.send(Err(detail.clone()));
                            }
                            // Context rejection and a zero-event stream failure
                            // are failed TURNS, not failed workers. The adapter
                            // remains connected, so retain it while the controller
                            // keeps the session in an actionable error state.
                            let behavior = crate::provider::behavior(&provider);
                            let worker_alive = crate::provider::keeps_worker_alive_for_behavior(
                                &behavior, &detail,
                            );
                            if worker_alive {
                                tracing::warn!(
                                    session = %sid,
                                    provider = %provider,
                                    "provider rejected a recoverable turn; keeping ACP worker alive"
                                );
                            }
                            // Every other prompt failure can include an agent/connection
                            // failure, including the subprocess dying mid-turn (surfaced by
                            // agent_main's child.wait() race) and a watchdog recycle of a
                            // live-but-silent wedge. Mark those Crashed so a resend/open
                            // replaces the dead worker. The idle watchdog only fires after
                            // 15 minutes with no turn progress and no pending
                            // permission — and it Cancels first, keeping the
                            // prompt future alive so a late response cannot crash the
                            // connection.
                            let err_stop = format!("error: {detail}");
                            sink.prompt_completed(&sid, cmid.as_deref(), "Error");
                            sink.record_prompt_observation(&sid, &err_stop, None, e.data.as_ref().and_then(serde_json::Value::as_object));
                            sink.push(&sid, Event::TurnEnd { usage: None, stop_reason: err_stop });
                            state.set_status(
                                if worker_alive {
                                    Status::Running
                                } else {
                                    Status::Crashed
                                },
                                Some(detail),
                            );
                        }
                    }
                    Ok(())
                })?;
            }
            AgentCommand::CancelTurn { target, cmid } => {
                let expected_prompt = state.current_prompt();
                crate::acp_wrap_up::fence_cancel_turn_hint(
                    expected_prompt.as_ref().map(|p| &p.wrap_up),
                    state.sink.wrap_up_hint_slot(&session_id).as_deref(),
                    &target.turn_id,
                );
                let connection = cx.clone();
                let state = Arc::clone(state);
                let acp_id = acp_id.clone();
                let session_id = session_id.clone();
                cx.clone().spawn(async move {
                    let _gate = state.steering_gate.lock().await;
                    let same_prompt = expected_prompt
                        .as_ref()
                        .zip(state.current_prompt().as_ref())
                        .is_some_and(|(expected, active)| Arc::ptr_eq(expected, active));
                    let outcome = if same_prompt
                        && state.sink.delivery_target_is_current(&session_id, &target)
                        && !state.sink.session_is_managed_read_only(&session_id)
                    {
                        state.sink.set_active_turn_nonce(&session_id, None);
                        state
                            .prompt_cancellation
                            .send_modify(|generation| *generation = generation.wrapping_add(1));
                        if connection
                            .send_notification(CancelNotification::new(acp_id))
                            .is_ok()
                        {
                            "cancel_requested"
                        } else {
                            "unknown"
                        }
                    } else {
                        "not_delivered"
                    };
                    state.sink.push(
                        &session_id,
                        Event::Update {
                            update: serde_json::json!({
                                "sessionUpdate":crate::runtime_wire::STEERING_RESULT_UPDATE,
                                "cmid":cmid, "outcome":outcome,
                            }),
                        },
                    );
                    Ok(())
                })?;
            }
            AgentCommand::Cancel => {
                crate::acp_wrap_up::fence_cancel_session(
                    state.current_prompt().as_ref().map(|p| &p.wrap_up),
                    || state.sink.set_active_turn_nonce(&session_id, None),
                );
                state
                    .prompt_cancellation
                    .send_modify(|generation| *generation = generation.wrapping_add(1));
                let _ = cx.send_notification(CancelNotification::new(acp_id.clone()));
                // Stop means the whole session. With the subagents capability,
                // claude-agent-acp keeps background subagents running after a
                // parent cancel (Codex cascades on its own), so stop every
                // child that may be stopped as well.
                for child in state.subagents.lock().cancellable() {
                    let _ = cx
                        .send_notification(CancelNotification::new(SessionId::new(child.as_str())));
                }
            }
            AgentCommand::CancelSubagent {
                subagent_session_id,
            } => {
                // Only a child that is working and whose adapter currently
                // grants `cancel` is addressed; anything else would reach an
                // adapter that may treat an unknown id as the whole session.
                if state.subagents.lock().can_cancel(&subagent_session_id) {
                    tracing::info!(session = %session_id, subagent = %subagent_session_id, "cancelling one subagent");
                    let _ = cx.send_notification(CancelNotification::new(SessionId::new(
                        subagent_session_id.as_str(),
                    )));
                } else {
                    state.sink.broadcast_error(
                        Some(session_id.clone()),
                        "This subagent can no longer be stopped.".to_owned(),
                    );
                }
            }
            AgentCommand::Permission {
                request_id,
                option_id,
            } => {
                state.pending_tools.lock().remove(&request_id);
                if let Some(tx) = state.pending.lock().remove(&request_id) {
                    let _ = tx.send(option_id.clone());
                }
                forget_url_elicitation(state, &request_id);
                let option_id = if state.elicitations.lock().remove(&request_id) {
                    elicitation_outcome(option_id.as_deref())
                } else {
                    option_id
                };
                state.sink.push(
                    &session_id,
                    Event::PermissionResolved {
                        request_id,
                        option_id,
                    },
                );
            }
            AgentCommand::SetConfigOption { config_id, value }
                if mode_config_id == Some(config_id.as_str()) && mode_select.is_some() =>
            {
                // A synthesized "mode" chip maps to ACP `session/set_mode` — the
                // Provider implements no `session/set_config_option` (it never
                // advertised config options; cowboy built this chip from its
                // session modes).
                let Some(mode_id) = value.as_str().map(str::to_owned) else {
                    tracing::warn!(?value, "set mode: non-string value");
                    continue;
                };
                let cx = cx.clone();
                let sink = Arc::clone(&state.sink);
                let sid = session_id.clone();
                let acp = acp_id.clone();
                let options = mode_select.clone().unwrap_or_default();
                let grok_config = Arc::clone(&grok_config);
                let current_permission_mode = Arc::clone(&current_permission_mode);
                let current_session_mode = Arc::clone(&current_session_mode);
                let mode_config_id = mode_config_id.expect("synthesized mode id");
                let is_grok = crate::provider::uses_xai_session_extensions(provider_id);
                let completion = config_completion.expect("config command completion");
                cx.clone().spawn(async move {
                    // Synthesized modes use their own RPC path. Keep repeated
                    // changes to the same option FIFO just like native config.
                    if let Some(previous) = previous_config {
                        let _ = wait_config_fences(vec![previous]).await;
                    }
                    let req = SetSessionModeRequest::new(acp, SessionModeId::new(mode_id.clone()));
                    match cx.send_request(req).block_task().await {
                        Ok(_) => {
                            *current_session_mode.lock() = Some(mode_id.clone());
                            // Re-push the chip with the new current so the dropdown
                            // sticks (a session-mode Provider may emit no
                            // current_mode_update for an explicit set).
                            let config = grok_config.lock().clone();
                            let published = if is_grok {
                                grok_cowboy_options(
                                    config.as_ref(),
                                    *current_permission_mode.lock(),
                                    Some(mode_config_id),
                                    Some(&options),
                                    Some(&mode_id),
                                )
                            } else {
                                vec![SessionConfigOption::select(
                                    mode_config_id,
                                    "Mode",
                                    mode_id,
                                    options,
                                )]
                            };
                            match serde_json::to_value(published) {
                                Ok(v) => sink.set_config_options(&sid, v),
                                Err(e) => {
                                    tracing::warn!(error = %e, "re-serializing synthesized mode options");
                                    return Ok(());
                                }
                            }
                            completion.finish(Ok(()));
                        }
                        Err(e) => sink.broadcast_error(Some(sid.clone()), format!("set mode: {e}")),
                    }
                    Ok(())
                })?;
            }
            AgentCommand::SetConfigOption { config_id, value }
                if crate::provider::uses_xai_session_extensions(provider_id)
                    && config_id == GROK_PERMISSION_CONFIG_ID =>
            {
                let Some(requested) = value.as_str() else {
                    state.sink.broadcast_error(
                        Some(session_id.clone()),
                        format!("set {config_id}: configuration value must be a string id"),
                    );
                    continue;
                };
                let Some(permission_mode) = GrokPermissionMode::parse(requested) else {
                    state.sink.broadcast_error(
                        Some(session_id.clone()),
                        format!("set {config_id}: unsupported Grok permission mode {requested:?}"),
                    );
                    continue;
                };
                match cx.send_notification(grok_permission_notification(permission_mode)) {
                    Ok(()) => {
                        *current_permission_mode.lock() = permission_mode;
                        let config = grok_config.lock().clone();
                        let session_mode = current_session_mode.lock().clone();
                        let published = grok_cowboy_options(
                            config.as_ref(),
                            permission_mode,
                            mode_config_id,
                            mode_select.as_deref(),
                            session_mode.as_deref(),
                        );
                        match serde_json::to_value(published) {
                            Ok(options) => {
                                state.sink.set_config_options(&session_id, options);
                                config_completion
                                    .expect("config command completion")
                                    .finish(Ok(()));
                            }
                            Err(error) => {
                                tracing::warn!(error = %error, "serializing Grok permission options");
                            }
                        }
                    }
                    Err(error) => state.sink.broadcast_error(
                        Some(session_id.clone()),
                        format!("set {config_id}: {error}"),
                    ),
                }
            }
            AgentCommand::SetConfigOption { config_id, value }
                if crate::provider::uses_xai_session_extensions(provider_id)
                    && matches!(
                        config_id.as_str(),
                        GROK_MODEL_CONFIG_ID | GROK_REASONING_CONFIG_ID
                    ) =>
            {
                let Some(requested) = value.as_str().map(str::to_owned) else {
                    state.sink.broadcast_error(
                        Some(session_id.clone()),
                        format!("set {config_id}: configuration value must be a string id"),
                    );
                    continue;
                };
                let Some(tx) = grok_config_tx.as_ref() else {
                    state.sink.broadcast_error(
                        Some(session_id.clone()),
                        "Grok configuration queue is unavailable".to_owned(),
                    );
                    continue;
                };
                if tx
                    .send(TrackedConfig {
                        change: GrokConfigChange {
                            config_id: config_id.clone(),
                            requested,
                        },
                        completion: config_completion.expect("config command completion"),
                    })
                    .is_err()
                {
                    state.sink.broadcast_error(
                        Some(session_id.clone()),
                        format!("set {config_id}: Grok configuration queue closed"),
                    );
                }
            }
            AgentCommand::SetConfigOption { config_id, value } => {
                if config_tx
                    .send(TrackedConfig {
                        change: ConfigChange { config_id, value },
                        completion: config_completion.expect("config command completion"),
                    })
                    .is_err()
                {
                    state.sink.broadcast_error(
                        Some(session_id.clone()),
                        "configuration queue closed".to_owned(),
                    );
                }
            }
        }
    }
    Ok(())
}

/// Spawn `spec`'s adapter, run the full ACP handshake, send one `prompt` in a
/// fresh session under `cwd`, and stream updates to stdout. Used by the
/// `try-agent` debug command to verify a provider end-to-end. Auto-approves the
/// first allow-style permission option.
pub async fn run_oneshot(spec: &LaunchSpec, cwd: PathBuf, prompt: String) -> Result<()> {
    let cwd =
        std::path::absolute(&cwd).with_context(|| format!("resolving cwd {}", cwd.display()))?;
    tracing::info!(provider = spec.id, cwd = %cwd.display(), "spawning agent");

    let mut command = Command::new(&spec.command);
    command.args(&spec.args);
    for (key, _) in std::env::vars_os() {
        if key
            .to_str()
            .is_some_and(|name| spec.removes_inherited_env(name))
        {
            command.env_remove(key);
        }
    }
    command.envs(&spec.env);
    let mut child = command
        .current_dir(&cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .with_context(|| format!("spawning provider {} ({})", spec.id, spec.command))?;

    let child_stdin = child.stdin.take().context("child stdin")?;
    let child_stdout = child.stdout.take().context("child stdout")?;
    let transport = ByteStreams::new(child_stdin.compat_write(), child_stdout.compat());
    let provider_id = &spec.id;

    let result = Client
        .builder()
        .name("cowboy-oneshot")
        .on_receive_notification(
            async move |notif: SessionNotification,
                        _cx: ConnectionTo<Agent>|
                        -> Result<(), Error> {
                use std::io::Write as _;
                match notif.update {
                    SessionUpdate::AgentMessageChunk(chunk)
                    | SessionUpdate::AgentThoughtChunk(chunk) => {
                        if let ContentBlock::Text(t) = chunk.content {
                            print!("{}", t.text);
                            let _ = std::io::stdout().flush();
                        }
                    }
                    SessionUpdate::ToolCall(tc) => eprintln!("\n[tool-call] {}", tc.title),
                    other => tracing::debug!(?other, "session update"),
                }
                Ok(())
            },
            agent_client_protocol::on_receive_notification!(),
        )
        .on_receive_request(
            async move |req: RequestPermissionRequest,
                        responder,
                        _cx: ConnectionTo<Agent>|
                        -> Result<(), Error> {
                let allow = req.options.iter().find(|o| {
                    matches!(
                        o.kind,
                        PermissionOptionKind::AllowOnce | PermissionOptionKind::AllowAlways
                    )
                });
                let outcome = match allow {
                    Some(opt) => {
                        tracing::info!(option = %opt.name, "auto-approving permission (try-agent)");
                        RequestPermissionOutcome::Selected(SelectedPermissionOutcome::new(
                            opt.option_id.clone(),
                        ))
                    }
                    None => RequestPermissionOutcome::Cancelled,
                };
                responder.respond(RequestPermissionResponse::new(outcome))
            },
            agent_client_protocol::on_receive_request!(),
        )
        .connect_with(transport, async move |cx: ConnectionTo<Agent>| {
            cx.send_request(initialize_request()).block_task().await?;

            let session = cx
                .send_request(new_session_request(provider_id, cwd.clone()))
                .block_task()
                .await?;
            tracing::info!(session_id = %session.session_id.0, "session created");

            let resp = cx
                .send_request(PromptRequest::new(
                    session.session_id,
                    vec![ContentBlock::from(prompt)],
                ))
                .block_task()
                .await?;

            println!("\n--- stop: {:?} ---", resp.stop_reason);
            Ok(())
        })
        .await;

    drop(child);
    result.map_err(|e| anyhow::anyhow!("acp connection: {e}"))
}

/// A Provider's startup milestone line, `[cowboy-claude] phase=<name>
/// totalMs=<ms>`, as its phase and milliseconds since launch.
fn startup_phase(line: &str) -> Option<(&str, f64)> {
    let rest = line.strip_prefix("[cowboy-claude] phase=")?;
    let (phase, total) = rest.split_once(" totalMs=")?;
    (!phase.is_empty()
        && phase.len() <= 40
        && phase
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte == b'-'))
    .then_some(())?;
    let total = total.parse::<u32>().ok()?;
    Some((phase, f64::from(total)))
}

/// Diagnostic stderr a healthy Provider writes on every start: Claude ACP
/// phase timings (`[session/create] sessionId=… phase=… durationMs=…`) and
/// Node's notice that bypass mode skips the permission callback.
fn routine_agent_stderr(line: &str) -> bool {
    let timing = line
        .strip_prefix("[session/")
        .and_then(|rest| rest.split_once("] sessionId="))
        .is_some_and(|(method, _)| {
            !method.is_empty()
                && method
                    .bytes()
                    .all(|byte| byte.is_ascii_lowercase() || byte == b'-')
        });
    timing
        || line.contains("[CLAUDE_SDK_CAN_USE_TOOL_SHADOWED]")
        || line == "(Use `node --trace-warnings ...` to show where the warning was created)"
}

#[cfg(test)]
mod startup_phase_tests {
    #[test]
    fn routine_stderr_is_recognized_and_failures_are_not() {
        for line in [
            "[session/create] sessionId=0d1e phase=settings durationMs=3 totalMs=40",
            "[session/query] sessionId=0d1e resume=0d1e apiType=native baseUrl=native",
            "[session/models] sessionId=0d1e phase=read-transcript-tail durationMs=1 totalMs=2",
            "(node:12) [CLAUDE_SDK_CAN_USE_TOOL_SHADOWED] Warning: canUseTool will not be invoked",
            "(Use `node --trace-warnings ...` to show where the warning was created)",
        ] {
            assert!(super::routine_agent_stderr(line), "{line}");
        }
        for line in [
            "claude auth status did not answer within 5 s; the identity is not refreshed",
            "Error: ENOSPC: no space left on device",
            "[session/Create] sessionId=x",
            "[session/] sessionId=x",
            "TypeError: cannot read properties of undefined",
        ] {
            assert!(!super::routine_agent_stderr(line), "{line}");
        }
    }

    #[test]
    fn startup_milestones_parse_and_other_lines_do_not() {
        assert_eq!(
            super::startup_phase("[cowboy-claude] phase=ready totalMs=3097"),
            Some(("ready", 3097.0))
        );
        for line in [
            "[cowboy-claude] phase=Ready totalMs=1",
            "[cowboy-claude] phase=ready totalMs=",
            "[cowboy-claude] phase=ready totalMs=1 extra",
            "phase=ready totalMs=1",
        ] {
            assert_eq!(super::startup_phase(line), None, "{line}");
        }
    }
}
