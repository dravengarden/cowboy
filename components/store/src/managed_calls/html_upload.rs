//! `cowboy widget html-upload <file>` (docs/widget-html.md §9.2): read an
//! HTML file in the agent's own process, with the agent's own permissions,
//! and stream it through the session's authenticated gateway as a staged
//! upload (`widgets.html_stage`), printing what to publish. The Controller
//! never reads the file; no model tokens carry its bytes.

use std::future::Future;
use std::path::PathBuf;
use std::time::Duration;

use clap::{Args, Subcommand};
use serde_json::{Value, json};

use super::cli::{exchange, wiring};
use super::protocol::Action;

/// Largest document one upload holds (one HTML source).
pub const UPLOAD_BYTES: usize = 4 * 1024 * 1024;
/// Bytes one append carries. An Agent API action's arguments are bounded at
/// 32 KiB serialized by the gateway (`agent_api::MAX_SOURCE_BYTES`), so a
/// chunk is sized to fit in Base64 with its envelope; the Controller accepts
/// chunks up to 128 KiB and at most 512 per upload (a whole 4 MiB source in
/// 22 KiB chunks is 187).
pub const CHUNK_BYTES: usize = 22 * 1024;
/// Attempts per step whose reply was lost or deferred.
const ATTEMPTS: usize = 8;

#[derive(Args)]
pub struct WidgetArgs {
    #[command(subcommand)]
    command: WidgetCommand,
}

#[derive(Subcommand)]
enum WidgetCommand {
    /// Upload an HTML file (≤ 4 MiB) for an `html_app` widget from inside a
    /// Cowboy session. Prints one JSON line with `staged`, `sha256`, `bytes`
    /// and `source`; publish `source` (`{staged, sha256}`) with
    /// `widgets.publish` or `widgets.update` within 15 minutes.
    HtmlUpload {
        file: PathBuf,
        /// Refuse unless the file has this SHA-256 (lowercase hex).
        #[arg(long)]
        sha256: Option<String>,
    },
}

/// `cowboy widget …`.
pub async fn run(args: WidgetArgs) -> anyhow::Result<()> {
    let WidgetCommand::HtmlUpload { file, sha256 } = args.command;
    let bytes = read_bounded(&file)?;
    let context = wiring().map_err(|code| {
        anyhow::anyhow!(
            "html-upload works only inside a Cowboy session ({code}); send small documents inline as source.html"
        )
    })?;
    // A new upload per invocation; its steps reuse this id when retried.
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_nanos());
    let operation = format!(
        "html-upload-{}-{}-{nanos}",
        &digest(&bytes)[..16],
        std::process::id()
    );
    let reply = upload(&bytes, sha256.as_deref(), &operation, |action| {
        let context = context.clone();
        async move { exchange(context, action, 0).await }
    })
    .await?;
    println!("{}", serde_json::to_string(&reply)?);
    Ok(())
}

fn read_bounded(file: &std::path::Path) -> anyhow::Result<Vec<u8>> {
    use std::io::Read as _;
    let handle = std::fs::File::open(file)
        .map_err(|error| anyhow::anyhow!("{}: {error}", file.display()))?;
    let mut bytes = Vec::new();
    handle
        .take(UPLOAD_BYTES as u64 + 1)
        .read_to_end(&mut bytes)?;
    anyhow::ensure!(
        !bytes.is_empty() && bytes.len() <= UPLOAD_BYTES,
        "{}: an HTML widget source holds 1 byte to 4 MiB",
        file.display()
    );
    Ok(bytes)
}

fn digest(bytes: &[u8]) -> String {
    use sha2::{Digest as _, Sha256};
    format!("{:x}", Sha256::digest(bytes))
}

fn invoke(arguments: Value, operation: String) -> Action {
    Action::AgentInvoke {
        action: "widgets.html_stage".into(),
        arguments,
        operation: Some(operation),
    }
}

fn code(reply: &Value) -> Option<&str> {
    reply
        .get("error")
        .and_then(|error| error.get("code"))
        .and_then(Value::as_str)
}

/// Send one idempotent step, retrying a lost reply or a byte-budget wait.
async fn send<F, Fut>(exchange: &mut F, arguments: &Value, operation: &str) -> anyhow::Result<Value>
where
    F: FnMut(Action) -> Fut,
    Fut: Future<Output = Value>,
{
    let mut last = Value::Null;
    for _ in 0..ATTEMPTS {
        let reply = exchange(invoke(arguments.clone(), operation.to_owned())).await;
        let wait = match code(&reply) {
            None => return Ok(reply),
            Some("rate_limited") => reply["retry_after_ms"].as_u64().unwrap_or(1000),
            // Every step is idempotent: a lost or refused-before-admission
            // exchange is sent again as it was.
            Some("gateway_unavailable" | "outcome_unknown" | "unavailable" | "capacity") => 500,
            Some(_) => return Ok(reply),
        };
        last = reply;
        tokio::time::sleep(Duration::from_millis(wait.min(30_000))).await;
    }
    anyhow::bail!("the upload did not complete: {last}")
}

/// Upload `bytes` through `exchange` (one gateway exchange per action);
/// returns the seal's value. On a definite failure the upload is aborted.
pub async fn upload<F, Fut>(
    bytes: &[u8],
    expected_sha256: Option<&str>,
    operation: &str,
    mut exchange: F,
) -> anyhow::Result<Value>
where
    F: FnMut(Action) -> Fut,
    Fut: Future<Output = Value>,
{
    let sha256 = digest(bytes);
    if let Some(expected) = expected_sha256 {
        anyhow::ensure!(
            expected.eq_ignore_ascii_case(&sha256),
            "the file's sha256 is {sha256}, not {expected}"
        );
    }
    let begun = send(&mut exchange, &json!({"step":"begin"}), operation).await?;
    if code(&begun) == Some("html_apps_disabled") {
        anyhow::bail!(
            "{}",
            begun["message"]
                .as_str()
                .unwrap_or("HTML apps are disabled on this Controller")
        );
    }
    let staged = begun["value"]["staged"]
        .as_str()
        .ok_or_else(|| anyhow::anyhow!("upload refused: {begun}"))?
        .to_owned();
    let result = append_and_seal(&mut exchange, bytes, &sha256, &staged, operation).await;
    if result.is_err() {
        // Best effort: give the staged bytes back now rather than at expiry.
        let _ = exchange(invoke(
            json!({"step":"abort","staged":staged}),
            format!("{operation}-abort"),
        ))
        .await;
    }
    result
}

async fn append_and_seal<F, Fut>(
    exchange: &mut F,
    bytes: &[u8],
    sha256: &str,
    staged: &str,
    operation: &str,
) -> anyhow::Result<Value>
where
    F: FnMut(Action) -> Fut,
    Fut: Future<Output = Value>,
{
    use base64::Engine as _;
    let mut offset = 0;
    while offset < bytes.len() {
        let end = (offset + CHUNK_BYTES).min(bytes.len());
        let arguments = json!({"step":"append","staged":staged,"offset":offset,
            "base64":base64::engine::general_purpose::STANDARD.encode(&bytes[offset..end])});
        let reply = send(exchange, &arguments, &format!("{operation}-a{offset}")).await?;
        offset = match code(&reply) {
            None => end,
            // The upload holds a prefix the Controller already has (an
            // earlier attempt): continue from there.
            Some("offset_mismatch") => reply["bytes"]
                .as_u64()
                .and_then(|held| usize::try_from(held).ok())
                .filter(|held| *held <= bytes.len())
                .ok_or_else(|| anyhow::anyhow!("upload refused: {reply}"))?,
            Some(_) => anyhow::bail!("upload refused: {reply}"),
        };
    }
    let sealed = send(
        exchange,
        &json!({"step":"seal","staged":staged,"bytes":bytes.len(),"sha256":sha256}),
        &format!("{operation}-seal"),
    )
    .await?;
    if code(&sealed).is_some() {
        anyhow::bail!("upload refused: {sealed}");
    }
    Ok(sealed["value"].clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The chunks fit the gateway's argument bound with their envelope.
    #[test]
    fn a_chunk_fits_one_agent_action() {
        use base64::Engine as _;
        let arguments = json!({"step":"append","staged":format!("stg-{}", "0".repeat(32)),
            "offset":UPLOAD_BYTES,
            "base64":base64::engine::general_purpose::STANDARD.encode(vec![0_u8; CHUNK_BYTES])});
        let action = invoke(
            arguments,
            format!("html-upload-{}-a{UPLOAD_BYTES}", "f".repeat(32)),
        );
        assert!(action.validate().is_ok());
    }

    /// A file whose digest differs from `--sha256` is refused before
    /// anything is sent.
    #[tokio::test]
    async fn a_digest_mismatch_sends_nothing() {
        let mut sent = 0;
        let refused = upload(b"<!doctype html>", Some(&"0".repeat(64)), "op", |_| {
            sent += 1;
            async { Value::Null }
        })
        .await;
        assert!(refused.is_err());
        assert_eq!(sent, 0);
    }
}
