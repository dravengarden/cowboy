//! Declarative A/B experiment management over the owner-authenticated
//! Cowboy HTTP API (`cowboy experiments ...`).

use super::*;

#[derive(Args)]
pub struct ExperimentsArgs {
    #[command(flatten)]
    connect: ConnectArgs,
    #[command(subcommand)]
    command: ExperimentsCommand,
}

#[derive(Clone, Copy, ValueEnum)]
enum OutputFormat {
    Json,
    Text,
}

#[derive(Subcommand)]
enum ExperimentsCommand {
    /// Apply a declarative JSON or TOML experiment spec (creates or updates draft).
    Apply {
        /// Path to a JSON or TOML ExperimentSpec file (or '-' for stdin).
        file: PathBuf,
        #[arg(long)]
        expected_revision: Option<i64>,
        #[arg(long)]
        reason: Option<String>,
        #[arg(long, value_enum, default_value_t = OutputFormat::Json)]
        format: OutputFormat,
    },
    /// List experiments owned by this account.
    List {
        #[arg(long)]
        state: Option<String>,
        #[arg(long)]
        layer: Option<String>,
        #[arg(long, value_enum, default_value_t = OutputFormat::Json)]
        format: OutputFormat,
    },
    /// Show experiment metadata, declarative spec, pending proposals, and audit trail.
    Show {
        id: String,
        #[arg(long)]
        revision: Option<i64>,
        #[arg(long, value_enum, default_value_t = OutputFormat::Json)]
        format: OutputFormat,
    },
    /// Compute live `decision_rule_insitu_v1` metrics report for an experiment.
    Report {
        id: String,
        /// `preregistered` (default) or `exploratory`.
        #[arg(long, default_value = "preregistered")]
        mode: String,
        #[arg(long)]
        provider: Option<String>,
        #[arg(long, value_enum, default_value_t = OutputFormat::Json)]
        format: OutputFormat,
    },
    /// Approve and atomically commit a pending human-approval proposal.
    Approve {
        proposal_id: String,
        #[arg(long)]
        operation: Option<String>,
        #[arg(long)]
        reason: Option<String>,
        #[arg(long, value_enum, default_value_t = OutputFormat::Json)]
        format: OutputFormat,
    },
    /// Reject a pending transition proposal.
    Reject {
        proposal_id: String,
        #[arg(long)]
        reason: Option<String>,
        #[arg(long, value_enum, default_value_t = OutputFormat::Json)]
        format: OutputFormat,
    },
    /// Pause a running experiment (safety brake; stops new enrollment).
    Pause {
        id: String,
        #[arg(long)]
        reason: Option<String>,
        #[arg(long, value_enum, default_value_t = OutputFormat::Json)]
        format: OutputFormat,
    },
    /// Activate an immediate safety fence across all active sessions of an experiment.
    Fence {
        id: String,
        #[arg(long)]
        reason: Option<String>,
        #[arg(long, value_enum, default_value_t = OutputFormat::Json)]
        format: OutputFormat,
    },
    /// Clear an active safety fence (transitions to `paused`, never auto-resumes).
    ClearFence {
        id: String,
        #[arg(long)]
        operation: Option<String>,
        #[arg(long)]
        reason: Option<String>,
        #[arg(long, value_enum, default_value_t = OutputFormat::Json)]
        format: OutputFormat,
    },
    /// Conclude an experiment and persist an immutable decision snapshot.
    Conclude {
        id: String,
        #[arg(long)]
        winner: Option<String>,
        #[arg(long)]
        reason: Option<String>,
        #[arg(long, value_enum, default_value_t = OutputFormat::Json)]
        format: OutputFormat,
    },
}

fn validate_segment(label: &str, value: &str) -> Result<()> {
    ensure!(
        !value.is_empty()
            && value.len() <= 128
            && value != "."
            && value != ".."
            && !value.contains('/')
            && !value.contains('?')
            && !value.contains('#'),
        "invalid {label}: {value}"
    );
    Ok(())
}

fn format_output(value: &Value, format: OutputFormat) -> Result<String> {
    match format {
        OutputFormat::Json => Ok(serde_json::to_string_pretty(value)?),
        OutputFormat::Text => {
            if let Some(items) = value.get("experiments").and_then(Value::as_array) {
                let mut lines = Vec::new();
                for item in items {
                    let exp = &item["experiment"];
                    let id = exp["id"].as_str().unwrap_or("?");
                    let state = exp["state"].as_str().unwrap_or("?");
                    let layer = exp["layer"].as_str().unwrap_or("?");
                    let rev = exp["revision"].as_i64().unwrap_or(0);
                    let assigned = item["randomized_assigned"].as_u64().unwrap_or(0);
                    let exposed = item["randomized_exposed"].as_u64().unwrap_or(0);
                    let pending = item["pending_proposals"].as_u64().unwrap_or(0);
                    lines.push(format!(
                        "{id}  [{state}]  layer={layer}  rev={rev}  assigned={assigned}  exposed={exposed}  pending={pending}"
                    ));
                }
                if lines.is_empty() {
                    return Ok("No experiments.".to_owned());
                }
                return Ok(lines.join("\n"));
            }
            if let Some(decision) = value.get("decision") {
                let id = value["experiment_id"].as_str().unwrap_or("?");
                let verdict = decision["decision"]
                    .as_str()
                    .or_else(|| decision["verdict"].as_str())
                    .unwrap_or("?");
                let mode = value["mode"].as_str().unwrap_or("preregistered");
                let coverage = value["telemetry_coverage"].as_f64().unwrap_or(0.0) * 100.0;
                let reasons = decision["reasons"]
                    .as_array()
                    .map(|arr| {
                        arr.iter()
                            .filter_map(Value::as_str)
                            .collect::<Vec<_>>()
                            .join(", ")
                    })
                    .unwrap_or_default();
                return Ok(format!(
                    "{id} ({mode}) verdict={verdict} coverage={coverage:.1}% reasons=[{reasons}]"
                ));
            }
            Ok(serde_json::to_string_pretty(value)?)
        }
    }
}

async fn run_apply(
    client: &Client,
    file: PathBuf,
    expected_revision: Option<i64>,
    reason: Option<String>,
) -> Result<String> {
    let text = if file.as_os_str() == "-" {
        use std::io::Read as _;
        let mut buf = String::new();
        std::io::stdin()
            .read_to_string(&mut buf)
            .context("reading experiment spec from stdin")?;
        buf
    } else {
        std::fs::read_to_string(&file)
            .with_context(|| format!("reading experiment spec {}", file.display()))?
    };
    let spec = cowboy::config::parse_experiment_spec_document(&text, file.to_str())?;
    let mut body = json!({ "spec": spec });
    if let Some(rev) = expected_revision {
        body["expected_revision"] = json!(rev);
    }
    if let Some(reason) = reason {
        body["reason"] = json!(reason);
    }
    client
        .expect(Method::POST, "/api/experiments", Some(&body))
        .await
}

pub async fn run(args: ExperimentsArgs) -> Result<()> {
    let client = Client::new(&args.connect)?;
    let (format, response) = match args.command {
        ExperimentsCommand::Apply {
            file,
            expected_revision,
            reason,
            format,
        } => (
            format,
            run_apply(&client, file, expected_revision, reason).await?,
        ),
        ExperimentsCommand::List {
            state,
            layer,
            format,
        } => {
            let mut qs = url::form_urlencoded::Serializer::new(String::new());
            let mut any = false;
            if let Some(s) = state {
                qs.append_pair("state", &s);
                any = true;
            }
            if let Some(l) = layer {
                qs.append_pair("layer", &l);
                any = true;
            }
            let path = if any {
                format!("/api/experiments?{}", qs.finish())
            } else {
                "/api/experiments".to_owned()
            };
            let resp = client.expect(Method::GET, &path, None).await?;
            (format, resp)
        }
        ExperimentsCommand::Show {
            id,
            revision,
            format,
        } => {
            validate_segment("experiment id", &id)?;
            let path = match revision {
                Some(rev) => format!("/api/experiments/{id}?revision={rev}"),
                None => format!("/api/experiments/{id}"),
            };
            let resp = client.expect(Method::GET, &path, None).await?;
            (format, resp)
        }
        ExperimentsCommand::Report {
            id,
            mode,
            provider,
            format,
        } => {
            validate_segment("experiment id", &id)?;
            let mut qs = url::form_urlencoded::Serializer::new(String::new());
            qs.append_pair("mode", &mode);
            if let Some(p) = provider {
                qs.append_pair("provider", &p);
            }
            let path = format!("/api/experiments/{id}/metrics?{}", qs.finish());
            let resp = client.expect(Method::GET, &path, None).await?;
            (format, resp)
        }
        ExperimentsCommand::Approve {
            proposal_id,
            operation,
            reason,
            format,
        } => {
            validate_segment("proposal id", &proposal_id)?;
            let mut body = json!({});
            if let Some(op) = operation {
                body["operation_id"] = json!(op);
            }
            if let Some(r) = reason {
                body["reason"] = json!(r);
            }
            let path = format!("/api/experiments/proposals/{proposal_id}/approve");
            let resp = client.expect(Method::POST, &path, Some(&body)).await?;
            (format, resp)
        }
        ExperimentsCommand::Reject {
            proposal_id,
            reason,
            format,
        } => {
            validate_segment("proposal id", &proposal_id)?;
            let body = json!({ "reason": reason });
            let path = format!("/api/experiments/proposals/{proposal_id}/reject");
            let resp = client.expect(Method::POST, &path, Some(&body)).await?;
            (format, resp)
        }
        ExperimentsCommand::Pause { id, reason, format } => {
            validate_segment("experiment id", &id)?;
            let body = json!({ "reason": reason });
            let path = format!("/api/experiments/{id}/pause");
            let resp = client.expect(Method::POST, &path, Some(&body)).await?;
            (format, resp)
        }
        ExperimentsCommand::Fence { id, reason, format } => {
            validate_segment("experiment id", &id)?;
            let body = json!({ "reason": reason });
            let path = format!("/api/experiments/{id}/fence");
            let resp = client.expect(Method::POST, &path, Some(&body)).await?;
            (format, resp)
        }
        ExperimentsCommand::ClearFence {
            id,
            operation,
            reason,
            format,
        } => {
            validate_segment("experiment id", &id)?;
            let mut body = json!({ "reason": reason });
            if let Some(op) = operation {
                body["operation_id"] = json!(op);
            }
            let path = format!("/api/experiments/{id}/clear-fence");
            let resp = client.expect(Method::POST, &path, Some(&body)).await?;
            (format, resp)
        }
        ExperimentsCommand::Conclude {
            id,
            winner,
            reason,
            format,
        } => {
            validate_segment("experiment id", &id)?;
            let body = json!({ "winner_arm": winner, "reason": reason });
            let path = format!("/api/experiments/{id}/conclude");
            let resp = client.expect(Method::POST, &path, Some(&body)).await?;
            (format, resp)
        }
    };
    match serde_json::from_str::<Value>(&response) {
        Ok(parsed) => println!("{}", format_output(&parsed, format)?),
        Err(_) => println!("{response}"),
    }
    Ok(())
}
