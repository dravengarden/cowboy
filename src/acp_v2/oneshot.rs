//! Use the same negotiated ACP driver for the Codex one-shot command.
use std::io::Write as _;
use std::path::PathBuf;
use std::sync::Arc;

use anyhow::Context as _;
use serde_json::Value;
use tokio::sync::{mpsc, oneshot};

use crate::acp::{AgentCommand, NativeStart, run_agent_with_sink};
use crate::agent_model::{Event, SessionUsage, Status};
use crate::agent_sink::AgentSink;
use crate::provider::LaunchSpec;

pub(in crate::acp) async fn run(
    spec: LaunchSpec,
    cwd: PathBuf,
    prompt: String,
) -> anyhow::Result<()> {
    let (commands, rx) = mpsc::unbounded_channel();
    let (completion, result) = oneshot::channel();
    commands
        .send(AgentCommand::Prompt(
            vec![prompt.into()],
            None,
            Some(completion),
        ))
        .map_err(|_| anyhow::anyhow!("one-shot command channel is closed"))?;
    let terminal = commands.downgrade();
    let worker = tokio::task::spawn_blocking(move || {
        let sink: Arc<dyn AgentSink> = Arc::new(Console { terminal });
        let id = format!("try-agent-{}", uuid::Uuid::new_v4());
        run_agent_with_sink(&spec, &id, cwd, NativeStart::New, false, rx, &sink)
    });
    let outcome = result.await;
    drop(commands);
    worker.await.context("joining the one-shot ACP driver")?;
    outcome
        .context("agent exited before completing the prompt")?
        .map_err(anyhow::Error::msg)?;
    Ok(())
}

struct Console {
    terminal: mpsc::WeakUnboundedSender<AgentCommand>,
}

impl AgentSink for Console {
    fn set_status(&self, _: &str, _: Status, _: Option<String>) {}

    fn push(&self, _: &str, event: Event) {
        match event {
            Event::Update { update }
                if matches!(
                    update["sessionUpdate"].as_str(),
                    Some("agent_message_chunk" | "agent_thought_chunk")
                ) =>
            {
                if let Some(text) = update["content"]["text"].as_str() {
                    print!("{text}");
                    let _ = std::io::stdout().flush();
                }
            }
            Event::Update { update } if update["sessionUpdate"] == "tool_call" => {
                if let Some(title) = update["title"].as_str() {
                    eprintln!("\n[tool-call] {title}");
                }
            }
            Event::PermissionRequest {
                request_id,
                options,
                ..
            } => {
                let option_id = options
                    .as_array()
                    .and_then(|options| {
                        options.iter().find(|option| {
                            matches!(option["kind"].as_str(), Some("allow_once" | "allow_always"))
                        })
                    })
                    .and_then(|option| option["optionId"].as_str())
                    .map(str::to_owned);
                if let Some(commands) = self.terminal.upgrade() {
                    let _ = commands.send(AgentCommand::Permission {
                        request_id,
                        option_id,
                    });
                }
            }
            Event::TurnEnd { stop_reason, .. } => println!("\n--- stop: {stop_reason} ---"),
            _ => {}
        }
    }

    fn push_tagged(&self, sid: &str, event: Event, _: Option<String>) {
        self.push(sid, event);
    }

    fn set_config_options(&self, _: &str, _: Value) {}
    fn set_agent_session_id(&self, _: &str, _: String) {}
    fn set_session_usage(&self, _: &str, _: SessionUsage) {}
    fn schedule_wakeup(&self, _: &str, _: i64, _: String) {}
    fn session_is_system(&self, _: &str) -> bool {
        false
    }
    fn broadcast_error(&self, _: Option<String>, _: String) {}
    fn requeue_prompt(&self, _: &str, _: String, _: Vec<Value>, _: Option<String>) {}
}
