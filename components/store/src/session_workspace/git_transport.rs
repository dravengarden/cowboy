//! Bounded Git transport retries for session workspace preparation.

use std::{ffi::OsStr, path::Path, time::Duration};

use anyhow::{Context as _, Result, bail};
use tokio::process::Command;

pub(super) const GIT_TIMEOUT: Duration = Duration::from_secs(30);

pub(super) async fn git_output<I, S>(repository: &Path, args: I) -> Result<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    let output = git_command(repository, args).await?;
    if !output.status.success() {
        bail!(
            "git failed in {}: {}",
            repository.display(),
            String::from_utf8_lossy(&output.stderr).trim()
        );
    }
    Ok(String::from_utf8(output.stdout)?.trim().to_owned())
}

/// Retry delays: a throttled shared egress IP can stay refused for tens of
/// seconds; the budget keeps `ls-remote` + `fetch` in the preparation wait.
const GIT_REMOTE_RETRY_SECS: [u64; 4] = [2, 5, 10, 20];
const GIT_REMOTE_RETRY_BUDGET: Duration = Duration::from_secs(60);

/// A remote operation (`ls-remote`, idempotent `fetch`) retried across a brief
/// network or SSH interruption, so one dropped connection does not crash a new
/// session. Repository or permission failures are returned at once.
pub(super) async fn git_remote_output<const N: usize>(
    repository: &Path,
    args: [&str; N],
) -> Result<String> {
    let started = tokio::time::Instant::now();
    let mut delays = GIT_REMOTE_RETRY_SECS.map(Duration::from_secs).into_iter();
    loop {
        match git_output(repository, args).await {
            Ok(output) => return Ok(output),
            Err(error) => {
                let Some(delay) = delays.next().filter(|delay| {
                    started.elapsed() + *delay <= GIT_REMOTE_RETRY_BUDGET
                        && is_transient_git_transport_failure(&format!("{error:#}"))
                }) else {
                    return Err(error);
                };
                tracing::warn!(
                    repository = %repository.display(),
                    operation = args[0],
                    retry_in_ms = delay.as_millis(),
                    error = %format!("{error:#}"),
                    "remote Git operation failed in transport; retrying"
                );
                tokio::time::sleep(delay).await;
            }
        }
    }
}

fn is_transient_git_transport_failure(message: &str) -> bool {
    const PERMANENT: &[&str] = &[
        "Permission denied",
        "Authentication failed",
        "Repository not found",
        "does not appear to be a git repository",
        "not a git repository",
        "couldn't find remote ref",
        "The requested URL returned error: 401",
        "The requested URL returned error: 403",
        "The requested URL returned error: 404",
        "HTTP 401",
        "HTTP 403",
        "HTTP 404",
    ];
    const TRANSIENT: &[&str] = &[
        "git timed out in",
        "Could not resolve hostname",
        "Temporary failure in name resolution",
        "Connection closed by",
        "Connection reset by",
        "Connection timed out",
        "Operation timed out",
        "kex_exchange_identification",
        "Network is unreachable",
        "the remote end hung up unexpectedly",
        "early EOF",
        "GnuTLS",
        "SSL_read",
        "SSL_connect",
        "SSL connection timeout",
        "OpenSSL SSL_",
        "TLS",
        "unexpected EOF",
        "Recv failure",
        "Send failure",
        "Empty reply from server",
        "Failed to connect to",
        "Could not resolve host:",
        "Unable to look up",
        "HTTP/2 stream",
        "RPC failed; curl",
        "RPC failed; HTTP 5",
        "The requested URL returned error: 5",
        "The requested URL returned error: 429",
        "Connection refused",
    ];
    !PERMANENT.iter().any(|needle| message.contains(needle))
        && TRANSIENT.iter().any(|needle| message.contains(needle))
}

pub(super) async fn git_command<I, S>(repository: &Path, args: I) -> Result<std::process::Output>
where
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    let mut command = Command::new("git");
    command
        .arg("-C")
        .arg(repository)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .kill_on_drop(true);
    tokio::time::timeout(GIT_TIMEOUT, command.output())
        .await
        .with_context(|| format!("git timed out in {}", repository.display()))?
        .with_context(|| format!("starting git in {}", repository.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_transport_failures_are_retried() {
        for transient in [
            "GnuTLS recv error (-110)",
            "OpenSSL SSL_read: Connection reset by peer",
            "TLS unexpected EOF",
            "HTTP/2 stream 1 was reset",
            "RPC failed; curl 56 Recv failure",
            "RPC failed; HTTP 502",
            "The requested URL returned error: 503",
            "The requested URL returned error: 429",
            "resolving origin default branch: git timed out in /work: deadline has elapsed",
            "git failed in /work: ssh: Could not resolve hostname github.com: Temporary failure in name resolution",
            "git failed in /work: Connection closed by 140.82.112.3 port 22\nfatal: Could not read from remote repository.",
            "git failed in /work: fatal: the remote end hung up unexpectedly",
        ] {
            assert!(is_transient_git_transport_failure(transient), "{transient}");
        }
        for permanent in [
            "RPC failed; curl 22 The requested URL returned error: 401",
            "RPC failed; curl 22 The requested URL returned error: 403",
            "RPC failed; curl 22 The requested URL returned error: 404",
            "Authentication failed",
            "Repository not found",
            "git failed in /work: fatal: 'origin' does not appear to be a git repository",
            "git failed in /work: git@github.com: Permission denied (publickey).",
            "git failed in /work: fatal: couldn't find remote ref refs/heads/main",
        ] {
            assert!(
                !is_transient_git_transport_failure(permanent),
                "{permanent}"
            );
        }
    }

    #[test]
    fn remote_retries_fit_the_preparation_deadline() {
        let backoff = Duration::from_secs(GIT_REMOTE_RETRY_SECS.iter().sum());
        assert!(backoff <= GIT_REMOTE_RETRY_BUDGET);
        // Both remote steps leave room in the Controller's 360 s wait.
        assert!(2 * (GIT_REMOTE_RETRY_BUDGET + GIT_TIMEOUT) <= Duration::from_secs(240));
    }
}
