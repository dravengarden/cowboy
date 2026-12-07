//! CLI for Cowboy Automations (`docs/automations.md`).
//!
//! Offline authoring commands (`init`, `schema`, `check`) operate locally with
//! zero code execution. Server-backed commands use this computer's `cowboy login`
//! over the authenticated HTTP API. Approval-sensitive mutations (`apply --approve`,
//! `approve`, `reject`, `resume`, `archive`) NEVER bypass the human browser
//! approval boundary: they create a short-lived single-use challenge and print
//! the Cowboy browser URL for interactive completion.

use std::path::{Path, PathBuf};

use anyhow::{Context as _, Result, bail, ensure};
use clap::{Args, Subcommand, ValueEnum};
use reqwest::Method;
use serde_json::{Value, json};

use super::{Client, ConnectArgs};
use crate::automations::capture::{CapturedContextBundle, capture_context_dir};
use crate::automations::schedule::compute_next_slot;
use crate::automations::spec::{ValidationPolicy, json_schema_v1, starter_template};
use crate::automations::valid_slug;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, ValueEnum)]
pub enum OutputFormat {
    #[default]
    Text,
    Json,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, ValueEnum)]
pub enum CliTemplate {
    #[default]
    Blank,
    DailyBriefing,
    RepoAudit,
}

impl CliTemplate {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Blank => "blank",
            Self::DailyBriefing => "daily-briefing",
            Self::RepoAudit => "repo-audit",
        }
    }
}

#[derive(Args)]
pub struct AutomationArgs {
    #[command(flatten)]
    connect: ConnectArgs,
    /// Output format (`text` or `json`).
    #[arg(long, value_enum, default_value_t = OutputFormat::Text, global = true)]
    format: OutputFormat,
    #[command(subcommand)]
    command: AutomationCommand,
}

#[derive(Subcommand)]
enum AutomationCommand {
    /// Scaffold a new Automation context directory (`automation.jsonc` + `prompt.md`).
    Init {
        /// Target directory to create or populate.
        dir: PathBuf,
        /// Starter template (`blank`, `daily-briefing`, `repo-audit`).
        #[arg(long, value_enum, default_value_t = CliTemplate::Blank)]
        template: CliTemplate,
        /// Automation slug (defaults to sanitized directory name).
        #[arg(long)]
        slug: Option<String>,
        /// Target execution Machine ID.
        #[arg(long, default_value = "hawk")]
        machine: String,
        /// Overwrite existing files in `dir`.
        #[arg(long, default_value_t = false)]
        force: bool,
    },
    /// Print the JSON Schema for `cowboy.automation/v1` (`automation.jsonc`).
    Schema,
    /// Validate an Automation context directory offline (zero code execution).
    Check {
        /// Path to the Automation context directory containing `automation.jsonc`.
        dir: PathBuf,
    },
    /// Compare a local context directory against the active revision on the Controller.
    Diff {
        /// Path to the local Automation context directory.
        dir: PathBuf,
        /// Existing Automation ID or slug (defaults to `spec.slug`).
        #[arg(long)]
        automation: Option<String>,
    },
    /// Stage an immutable revision bundle (`pending_approval`) on the Controller.
    Stage {
        /// Path to the local Automation context directory.
        dir: PathBuf,
        /// Existing Automation ID or slug (defaults to `spec.slug`).
        #[arg(long)]
        automation: Option<String>,
        /// Stable operation ID for idempotent retries.
        #[arg(long)]
        operation: Option<String>,
    },
    /// Stage a revision and initiate a single-use human browser approval challenge.
    Apply {
        /// Path to the local Automation context directory.
        dir: PathBuf,
        /// Explicitly request a browser approval challenge after staging.
        #[arg(long, default_value_t = false)]
        approve: bool,
        /// Existing Automation ID or slug (defaults to `spec.slug`).
        #[arg(long)]
        automation: Option<String>,
        /// Stable operation ID for idempotent retries.
        #[arg(long)]
        operation: Option<String>,
    },
    /// Initiate a human browser approval challenge for a staged revision.
    Approve {
        /// Automation ID or slug.
        automation: String,
        /// Exact revision ID to approve.
        #[arg(long)]
        revision: String,
    },
    /// Initiate a human browser rejection challenge for a staged revision.
    Reject {
        /// Automation ID or slug.
        automation: String,
        /// Exact revision ID to reject.
        #[arg(long)]
        revision: String,
    },
    /// List Automations visible to this user.
    List {
        /// Include archived Automations.
        #[arg(long, default_value_t = false)]
        include_archived: bool,
    },
    /// Show details, active revision, and pending revision for one Automation.
    Show {
        /// Automation ID or slug.
        automation: String,
    },
    /// List recent runs for one Automation.
    Runs {
        /// Automation ID or slug.
        automation: String,
        #[arg(long, default_value_t = 20, value_parser = clap::value_parser!(u32).range(1..=100))]
        limit: u32,
    },
    /// Pause scheduled dispatch for an Automation.
    Pause {
        /// Automation ID or slug.
        automation: String,
        #[arg(long)]
        operation: Option<String>,
    },
    /// Initiate a human browser challenge to resume a paused or circuit-open Automation.
    Resume {
        /// Automation ID or slug.
        automation: String,
    },
    /// Trigger an immediate manual run (subject to manual-run rate limit and overlap policy).
    RunNow {
        /// Automation ID or slug.
        automation: String,
        #[arg(long)]
        operation: Option<String>,
    },
    /// Initiate a human browser challenge to archive an Automation.
    Archive {
        /// Automation ID or slug.
        automation: String,
    },
}

pub async fn run(args: AutomationArgs) -> Result<()> {
    let format = args.format;
    match args.command {
        AutomationCommand::Init {
            dir,
            template,
            slug,
            machine,
            force,
        } => {
            let output = run_init(&dir, template, slug.as_deref(), &machine, force)?;
            emit(format, &output, |v| {
                format!(
                    "initialized automation `{}` in {} (template: {})",
                    v["slug"].as_str().unwrap_or(""),
                    v["dir"].as_str().unwrap_or(""),
                    v["template"].as_str().unwrap_or("")
                )
            })
        }
        AutomationCommand::Schema => {
            let schema = json_schema_v1();
            println!("{}", serde_json::to_string_pretty(&schema)?);
            Ok(())
        }
        AutomationCommand::Check { dir } => {
            let output = run_check(&dir)?;
            let valid = output["valid"].as_bool().unwrap_or(false);
            emit(format, &output, format_check_text)?;
            ensure!(valid, "automation validation failed");
            Ok(())
        }
        other => run_remote(&args.connect, format, other).await,
    }
}

async fn run_remote(
    connect: &ConnectArgs,
    format: OutputFormat,
    command: AutomationCommand,
) -> Result<()> {
    let client = Client::new(connect)?;
    match command {
        AutomationCommand::List { include_archived } => {
            let path = if include_archived {
                "/api/automations?include_archived=true"
            } else {
                "/api/automations"
            };
            let val: Value = serde_json::from_str(&client.expect(Method::GET, path, None).await?)?;
            emit(format, &val, format_list_text)
        }
        AutomationCommand::Show { automation } => {
            let path = automation_path(&automation, "")?;
            let val: Value = serde_json::from_str(&client.expect(Method::GET, &path, None).await?)?;
            emit(format, &val, |v| {
                serde_json::to_string_pretty(v).unwrap_or_default()
            })
        }
        AutomationCommand::Runs { automation, limit } => {
            let path = format!("{}?limit={limit}", automation_path(&automation, "/runs")?);
            let val: Value = serde_json::from_str(&client.expect(Method::GET, &path, None).await?)?;
            emit(format, &val, |v| {
                serde_json::to_string_pretty(v).unwrap_or_default()
            })
        }
        AutomationCommand::Diff { dir, automation } => {
            run_diff(&client, format, &dir, automation.as_deref()).await
        }
        AutomationCommand::Stage {
            dir,
            automation,
            operation,
        } => {
            let staged =
                stage_dir(&client, &dir, automation.as_deref(), operation.as_deref()).await?;
            emit(format, &staged, |v| {
                format!(
                    "staged revision {} for {} (status: {})",
                    v["revision_id"].as_str().unwrap_or(""),
                    v["automation_id"].as_str().unwrap_or(""),
                    v["approval_status"].as_str().unwrap_or("pending")
                )
            })
        }
        AutomationCommand::Apply {
            dir,
            approve,
            automation,
            operation,
        } => {
            run_apply(
                &client,
                format,
                &dir,
                approve,
                automation.as_deref(),
                operation.as_deref(),
            )
            .await
        }
        AutomationCommand::Approve {
            automation,
            revision,
        } => {
            let challenge =
                create_challenge(&client, &automation, "approve", Some(&revision)).await?;
            emit(format, &challenge, format_challenge_text)
        }
        AutomationCommand::Reject {
            automation,
            revision,
        } => {
            let challenge =
                create_challenge(&client, &automation, "reject", Some(&revision)).await?;
            emit(format, &challenge, format_challenge_text)
        }
        AutomationCommand::Pause {
            automation,
            operation,
        } => {
            let op = operation.unwrap_or_else(|| crate::model::short_id::mint_l("op"));
            let path = automation_path(&automation, "/pause")?;
            let val: Value = serde_json::from_str(
                &client
                    .expect(Method::POST, &path, Some(&json!({ "operation_id": op })))
                    .await?,
            )?;
            emit(format, &val, |v| {
                format!(
                    "paused {}",
                    v["automation_id"].as_str().unwrap_or(&automation)
                )
            })
        }
        AutomationCommand::Resume { automation } => {
            let challenge = create_challenge(&client, &automation, "resume_circuit", None).await?;
            emit(format, &challenge, format_challenge_text)
        }
        AutomationCommand::RunNow {
            automation,
            operation,
        } => {
            let op = operation.unwrap_or_else(|| crate::model::short_id::mint_l("op"));
            let path = automation_path(&automation, "/run-now")?;
            let val: Value = serde_json::from_str(
                &client
                    .expect(Method::POST, &path, Some(&json!({ "operation_id": op })))
                    .await?,
            )?;
            emit(format, &val, |v| {
                format!(
                    "admitted manual run {} (state: {})",
                    v["run_id"].as_str().unwrap_or(""),
                    v["state"].as_str().unwrap_or("")
                )
            })
        }
        AutomationCommand::Archive { automation } => {
            let challenge = create_challenge(&client, &automation, "archive", None).await?;
            emit(format, &challenge, format_challenge_text)
        }
        AutomationCommand::Init { .. }
        | AutomationCommand::Schema
        | AutomationCommand::Check { .. } => unreachable!(),
    }
}

async fn run_diff(
    client: &Client,
    format: OutputFormat,
    dir: &Path,
    automation: Option<&str>,
) -> Result<()> {
    let captured = capture_context_dir(dir, ValidationPolicy::default())?;
    let target = automation
        .map(str::to_owned)
        .unwrap_or_else(|| captured.spec.slug.clone());
    let path = automation_path(&target, "")?;
    let remote: Value = serde_json::from_str(&client.expect(Method::GET, &path, None).await?)?;
    let remote_digest = remote
        .pointer("/active_revision/bundle_definition_digest")
        .or_else(|| remote.pointer("/active_revision/definition_digest"))
        .and_then(Value::as_str);
    let remote_tree = remote
        .pointer("/active_revision/context_tree_digest")
        .and_then(Value::as_str);
    let output = json!({
        "automation": target,
        "local_definition_digest": captured.definition_digest,
        "remote_definition_digest": remote_digest,
        "local_context_tree_digest": captured.context_tree_digest,
        "remote_context_tree_digest": remote_tree,
        "changed": remote_digest != Some(captured.definition_digest.as_str())
            || remote_tree != Some(captured.context_tree_digest.as_str()),
        "file_count": captured.files.len(),
        "total_bytes": captured.bundle_bytes,
    });
    emit(format, &output, |v| {
        format!(
            "automation {}: changed={} (local={}, remote={})",
            v["automation"].as_str().unwrap_or(""),
            v["changed"].as_bool().unwrap_or(true),
            v["local_context_tree_digest"].as_str().unwrap_or(""),
            v["remote_context_tree_digest"].as_str().unwrap_or("<none>")
        )
    })
}

async fn run_apply(
    client: &Client,
    format: OutputFormat,
    dir: &Path,
    approve: bool,
    automation: Option<&str>,
    operation: Option<&str>,
) -> Result<()> {
    let staged = stage_dir(client, dir, automation, operation).await?;
    if !approve {
        return emit(format, &staged, |v| {
            format!(
                "staged revision {} for {} (pass --approve to request a browser approval link)",
                v["revision_id"].as_str().unwrap_or(""),
                v["automation_id"].as_str().unwrap_or("")
            )
        });
    }
    let automation_id = staged["automation_id"]
        .as_str()
        .context("stage response missing automation_id")?;
    let revision_id = staged["revision_id"]
        .as_str()
        .context("stage response missing revision_id")?;
    let challenge = create_challenge(client, automation_id, "approve", Some(revision_id)).await?;
    let combined = json!({ "staged": staged, "approval_challenge": challenge });
    emit(format, &combined, format_challenge_text)
}

async fn stage_dir(
    client: &Client,
    dir: &Path,
    automation: Option<&str>,
    operation: Option<&str>,
) -> Result<Value> {
    let captured = capture_context_dir(dir, ValidationPolicy::default())?;
    let target = automation.unwrap_or(&captured.spec.slug);
    let op = operation
        .map(str::to_owned)
        .unwrap_or_else(|| crate::model::short_id::mint_l("op"));
    let path = automation_path(target, "/stage")?;
    let body = stage_payload(&captured, &op);
    let raw = client.expect(Method::POST, &path, Some(&body)).await?;
    serde_json::from_str(&raw).context("decoding stage response")
}

fn stage_payload(captured: &CapturedContextBundle, operation_id: &str) -> Value {
    json!({
        "operation_id": operation_id,
        "slug": captured.spec.slug,
        "spec": captured.spec,
        "prompt_text": captured.prompt_text,
        "files": captured.files,
    })
}

async fn create_challenge(
    client: &Client,
    automation: &str,
    action: &str,
    revision_id: Option<&str>,
) -> Result<Value> {
    // CLI creates a secret-free approval intent only; confirmation proof is minted
    // and consumed inside a freshly stepped-up interactive browser session.
    let path = automation_path(automation, "/intents")?;
    let body = json!({
        "action": action,
        "revision_id": revision_id,
        "operation_id": crate::model::short_id::mint_l("op"),
    });
    let raw = client.expect(Method::POST, &path, Some(&body)).await?;
    serde_json::from_str(&raw).context("decoding approval intent response")
}

fn automation_path(id_or_slug: &str, suffix: &str) -> Result<String> {
    ensure!(
        !id_or_slug.is_empty()
            && id_or_slug.len() <= 128
            && id_or_slug
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_')),
        "invalid automation identifier `{id_or_slug}`"
    );
    Ok(format!("/api/automations/{id_or_slug}{suffix}"))
}

pub(crate) fn run_init(
    dir: &Path,
    template: CliTemplate,
    slug: Option<&str>,
    machine: &str,
    force: bool,
) -> Result<Value> {
    let derived_slug = match slug {
        Some(explicit) => explicit.to_owned(),
        None => sanitize_slug(
            dir.file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("my-automation"),
        ),
    };
    ensure!(
        valid_slug(&derived_slug),
        "slug `{derived_slug}` must match ^[a-z0-9][a-z0-9-]{{0,62}}$"
    );
    let template_name = template.as_str();
    let files = starter_template(template_name, &derived_slug, machine)?;
    if !force {
        for (rel, _) in &files {
            let target = dir.join(rel);
            if target.exists() {
                bail!(
                    "refusing to overwrite existing file {} (pass --force to overwrite)",
                    target.display()
                );
            }
        }
    }
    std::fs::create_dir_all(dir)
        .with_context(|| format!("creating automation directory {}", dir.display()))?;
    let mut written = Vec::with_capacity(files.len());
    for (rel, content) in files {
        let target = dir.join(&rel);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(&target, content)
            .with_context(|| format!("writing {}", target.display()))?;
        written.push(rel);
    }
    Ok(json!({
        "dir": dir.display().to_string(),
        "slug": derived_slug,
        "machine": machine,
        "template": template_name,
        "files": written,
    }))
}

pub(crate) fn run_check(dir: &Path) -> Result<Value> {
    let policy = ValidationPolicy::default();
    match capture_context_dir(dir, policy) {
        Ok(captured) => {
            let now_ms = chrono::Utc::now().timestamp_millis();
            let mut next_slots = Vec::new();
            let mut cursor = now_ms;
            let mut last_slot: Option<i64> = None;
            for _ in 0..3 {
                match compute_next_slot(
                    &captured.spec.slug,
                    &captured.spec.trigger,
                    now_ms,
                    last_slot,
                    cursor,
                ) {
                    Ok(Some(slot)) => {
                        next_slots.push(json!({
                            "nominal_slot_ms": slot.nominal_slot_ms,
                            "due_at_ms": slot.due_at_ms,
                            "jitter_ms": slot.due_at_ms.saturating_sub(slot.nominal_slot_ms),
                        }));
                        last_slot = Some(slot.nominal_slot_ms);
                        cursor = slot.nominal_slot_ms.saturating_add(1_000);
                    }
                    Ok(None) | Err(_) => break,
                }
            }
            Ok(json!({
                "valid": true,
                "dir": dir.display().to_string(),
                "slug": captured.spec.slug,
                "title": captured.spec.title,
                "execution_profile": captured.spec.agent.execution_profile,
                "read_confinement": captured.spec.agent.read_confinement,
                "workspace_mode": captured.spec.target.workspace.mode,
                "execution_machine": captured.spec.target.machine,
                "provider": captured.spec.agent.provider,
                "definition_digest": captured.definition_digest,
                "context_tree_digest": captured.context_tree_digest,
                "file_count": captured.files.len(),
                "total_bytes": captured.bundle_bytes,
                "next_slots": next_slots,
                "diagnostics": [],
            }))
        }
        Err(error) => Ok(json!({
            "valid": false,
            "dir": dir.display().to_string(),
            "diagnostics": [{
                "severity": "error",
                "message": error.to_string(),
            }],
        })),
    }
}

fn sanitize_slug(raw: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = true;
    for ch in raw.chars() {
        let lower = ch.to_ascii_lowercase();
        if lower.is_ascii_lowercase() || lower.is_ascii_digit() {
            out.push(lower);
            prev_dash = false;
        } else if !prev_dash && out.len() < 62 {
            out.push('-');
            prev_dash = true;
        }
        if out.len() >= 63 {
            break;
        }
    }
    let trimmed = out.trim_matches('-').to_owned();
    if trimmed.is_empty() {
        "automation".to_owned()
    } else {
        trimmed
    }
}

fn emit<F>(format: OutputFormat, value: &Value, render_text: F) -> Result<()>
where
    F: FnOnce(&Value) -> String,
{
    match format {
        OutputFormat::Json => println!("{}", serde_json::to_string_pretty(value)?),
        OutputFormat::Text => println!("{}", render_text(value)),
    }
    Ok(())
}

fn format_check_text(v: &Value) -> String {
    if v["valid"].as_bool() == Some(true) {
        format!(
            "OK `{}` ({})\n  profile:   {} ({})\n  workspace: {}\n  machine:   {}\n  digest:    {}\n  tree:      {} ({} files, {} bytes)",
            v["slug"].as_str().unwrap_or(""),
            v["title"].as_str().unwrap_or(""),
            v["execution_profile"].as_str().unwrap_or(""),
            v["read_confinement"].as_str().unwrap_or(""),
            v["workspace_mode"].as_str().unwrap_or(""),
            v["execution_machine"].as_str().unwrap_or(""),
            v["definition_digest"].as_str().unwrap_or(""),
            v["context_tree_digest"].as_str().unwrap_or(""),
            v["file_count"].as_u64().unwrap_or(0),
            v["total_bytes"].as_u64().unwrap_or(0),
        )
    } else {
        let msg = v
            .pointer("/diagnostics/0/message")
            .and_then(Value::as_str)
            .unwrap_or("invalid automation directory");
        format!("INVALID: {msg}")
    }
}

fn format_list_text(v: &Value) -> String {
    let Some(items) = v["automations"].as_array() else {
        return serde_json::to_string_pretty(v).unwrap_or_default();
    };
    if items.is_empty() {
        return "no automations configured".to_owned();
    }
    items
        .iter()
        .map(|item| {
            format!(
                "{}\t{}\t{}\t{}",
                item["id"].as_str().unwrap_or(""),
                item["slug"].as_str().unwrap_or(""),
                item["state"].as_str().unwrap_or(""),
                item["title"].as_str().unwrap_or(""),
            )
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn format_challenge_text(v: &Value) -> String {
    let challenge = v.get("approval_challenge").unwrap_or(v);
    let url = challenge["approval_url"].as_str().unwrap_or("");
    let action = challenge["action"].as_str().unwrap_or("approve");
    let expires = challenge["expires_at_ms"].as_i64().unwrap_or(0);
    format!(
        "Human browser approval required for `{action}`.\nOpen this URL in your authenticated Cowboy browser session (expires_at_ms={expires}):\n  {url}"
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use clap::Parser;

    #[derive(Parser)]
    struct Wrapper {
        #[command(flatten)]
        args: AutomationArgs,
    }

    #[test]
    fn cli_parses_offline_and_remote_automation_subcommands() {
        let parsed = Wrapper::try_parse_from([
            "automation",
            "--format",
            "json",
            "init",
            "/tmp/daily-briefing",
            "--template",
            "daily-briefing",
            "--machine",
            "hawk",
        ])
        .expect("parse init");
        assert_eq!(parsed.args.format, OutputFormat::Json);
        assert!(matches!(
            parsed.args.command,
            AutomationCommand::Init { .. }
        ));

        let apply = Wrapper::try_parse_from([
            "automation",
            "apply",
            "/tmp/daily-briefing",
            "--approve",
            "--automation",
            "daily-briefing",
        ])
        .expect("parse apply --approve");
        assert!(matches!(
            apply.args.command,
            AutomationCommand::Apply { approve: true, .. }
        ));
    }

    #[test]
    fn offline_init_and_check_round_trip_for_all_templates() {
        for template in [
            CliTemplate::Blank,
            CliTemplate::DailyBriefing,
            CliTemplate::RepoAudit,
        ] {
            let dir = tempfile::tempdir().unwrap();
            let init_out = run_init(dir.path(), template, Some("sample-job"), "hawk", false)
                .expect("init succeeds");
            assert_eq!(init_out["slug"], "sample-job");
            let check_out = run_check(dir.path()).expect("check runs");
            assert_eq!(check_out["valid"], true, "check output: {check_out}");
            if template != CliTemplate::Blank {
                assert_eq!(check_out["next_slots"].as_array().unwrap().len(), 3);
            }
        }
    }

    #[test]
    fn offline_init_refuses_overwrite_without_force() {
        let dir = tempfile::tempdir().unwrap();
        run_init(dir.path(), CliTemplate::Blank, Some("job-1"), "hawk", false).unwrap();
        assert!(run_init(dir.path(), CliTemplate::Blank, Some("job-1"), "hawk", false).is_err());
        assert!(run_init(dir.path(), CliTemplate::Blank, Some("job-1"), "hawk", true).is_ok());
    }
}
