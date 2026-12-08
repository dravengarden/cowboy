//! Target-authoritative `workspace_root`, `cwd`, and positive-allowlist
//! environment validation for background commands.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use anyhow::{Context as _, Result, bail, ensure};

use super::init::{is_strict_descendant, is_under};

/// Authoritative workspace binding resolved on Target Machine.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerifiedWorkspace {
    pub workspace_root: PathBuf,
    pub source_path: Option<PathBuf>,
    pub cwd: PathBuf,
}

/// Validate `workspace_root`, `source_path`, and optional `cwd` strictly
/// against Target Machine authority:
/// - If `bound_workspace` is `Some((bound_root, bound_source))` (session has an
///   active binding in `execution_manager`), the request MUST match that exact
///   binding (`workspace_mismatch` otherwise).
/// - Otherwise (local-execution session), `workspace_root` MUST equal one of
///   the Machine's registered `workspaces` OR be a strict leaf worktree beneath
///   one of `worktree_roots` (never `/`, never `state_dir`, never a container
///   `worktree_root` itself, never inside masked Machine state).
pub fn validate_workspace_and_cwd(
    state_dir: &Path,
    bound_workspace: Option<(PathBuf, Option<PathBuf>)>,
    registered_workspaces: &[PathBuf],
    worktree_roots: &[PathBuf],
    requested_root: &str,
    requested_source: Option<&str>,
    requested_cwd: Option<&str>,
) -> Result<VerifiedWorkspace> {
    let canonical_state = state_dir
        .canonicalize()
        .context("resolving Machine state_dir")?;
    ensure!(
        canonical_state.is_dir(),
        "Machine state_dir is not a directory"
    );
    let req_root_path = Path::new(requested_root);
    ensure!(
        req_root_path.is_absolute() && !requested_root.contains('\0'),
        "invalid_workspace_root"
    );
    let canonical_root =
        fs::canonicalize(req_root_path).map_err(|_| anyhow::anyhow!("workspace_unavailable"))?;
    ensure!(
        canonical_root.is_dir() && canonical_root != Path::new("/"),
        "invalid_workspace_root"
    );
    ensure!(
        canonical_root != canonical_state,
        "workspace_mismatch: workspace_root cannot equal state_dir"
    );

    let canonical_source = match requested_source {
        Some(raw) => {
            let p = Path::new(raw);
            ensure!(
                p.is_absolute() && !raw.contains('\0'),
                "invalid_source_path"
            );
            let c = fs::canonicalize(p).map_err(|_| anyhow::anyhow!("source_path_unavailable"))?;
            ensure!(c.is_dir(), "invalid_source_path");
            Some(c)
        }
        None => None,
    };

    if let Some((bound_root, bound_source)) = bound_workspace {
        let canonical_bound_root =
            fs::canonicalize(&bound_root).map_err(|_| anyhow::anyhow!("workspace_unavailable"))?;
        ensure!(canonical_root == canonical_bound_root, "workspace_mismatch");
        if let Some(expected_src) = bound_source {
            let canonical_expected_src = fs::canonicalize(&expected_src)
                .map_err(|_| anyhow::anyhow!("source_path_unavailable"))?;
            if let Some(ref got_src) = canonical_source {
                ensure!(*got_src == canonical_expected_src, "workspace_mismatch");
            }
        }
    } else {
        // Local session: verify against registered workspaces or strict leaf worktree.
        let mut allowed = false;
        for ws in registered_workspaces {
            if let Ok(canon_ws) = fs::canonicalize(ws)
                && (canonical_root == canon_ws || is_strict_descendant(&canonical_root, &canon_ws))
            {
                allowed = true;
                break;
            }
        }
        if !allowed {
            for wt_root in worktree_roots {
                if let Ok(canon_wt) = fs::canonicalize(wt_root)
                    && is_strict_descendant(&canonical_root, &canon_wt)
                {
                    allowed = true;
                    break;
                }
            }
        }
        ensure!(allowed, "workspace_mismatch");
        // Explicitly refuse any container worktree_root itself.
        for wt_root in worktree_roots {
            if let Ok(canon_wt) = fs::canonicalize(wt_root) {
                ensure!(canonical_root != canon_wt, "workspace_mismatch");
            }
        }
    }

    // Reject workspaces inside private subdirectories of `state_dir` (anything
    // under `state_dir` other than a strict descendant of `state_dir/worktrees`).
    let state_worktrees = canonical_state.join("worktrees");
    if is_under(&canonical_root, &canonical_state) {
        ensure!(
            is_strict_descendant(&canonical_root, &state_worktrees),
            "workspace_mismatch"
        );
    }

    // Validate requested `cwd` (defaulting to `canonical_root`).
    let canonical_cwd = match requested_cwd {
        None => canonical_root.clone(),
        Some(raw) => {
            ensure!(!raw.contains('\0'), "invalid_cwd");
            let candidate = if Path::new(raw).is_absolute() {
                PathBuf::from(raw)
            } else {
                canonical_root.join(raw)
            };
            let canon = fs::canonicalize(&candidate).map_err(|_| anyhow::anyhow!("invalid_cwd"))?;
            ensure!(
                canon.is_dir() && is_under(&canon, &canonical_root),
                "invalid_cwd"
            );
            canon
        }
    };

    Ok(VerifiedWorkspace {
        workspace_root: canonical_root,
        source_path: canonical_source,
        cwd: canonical_cwd,
    })
}

/// Build the closed positive-allowlist environment for a background command,
/// matching `machine_cli/execution.rs:990-1015`, overriding `TMPDIR=/tmp`, and
/// stripping `XDG_RUNTIME_DIR`, `COWBOY_*`, `DBUS_*`, `SYSTEMD_*`, `BASH_ENV`,
/// `ENV`, `NODE_OPTIONS`, and `LD_*`.
pub fn build_environment(
    extra_environment: &[String],
    storage_environment: BTreeMap<String, String>,
) -> Result<BTreeMap<String, String>> {
    let mut env: BTreeMap<String, String> = crate::execution_target_environment::BASE
        .into_iter()
        .chain(extra_environment.iter().map(String::as_str))
        .filter(|name| is_permitted_env_key(name))
        .filter_map(|key| std::env::var(key).ok().map(|value| (key.to_owned(), value)))
        .collect();
    for (k, v) in storage_environment {
        if is_permitted_env_key(&k) {
            env.insert(k, v);
        }
    }
    env.insert("TMPDIR".to_owned(), "/tmp".to_owned());
    env.remove("XDG_RUNTIME_DIR");
    if env.len() > crate::execution_target_environment::MAX {
        bail!("environment_limit_exceeded");
    }
    Ok(env)
}

#[must_use]
pub fn is_permitted_env_key(name: &str) -> bool {
    if !crate::execution_target_environment::allowed(name) {
        return false;
    }
    if name == "XDG_RUNTIME_DIR"
        || name == "BASH_ENV"
        || name == "ENV"
        || name == "NODE_OPTIONS"
        || name == "COWBOY_CALL_CONTEXT"
        || name.starts_with("COWBOY_")
        || name.starts_with("DBUS_")
        || name.starts_with("SYSTEMD_")
        || name.starts_with("LD_")
    {
        return false;
    }
    true
}

/// Resolve a clean POSIX shell executable on Target Machine.
#[must_use]
pub fn resolve_shell() -> PathBuf {
    for candidate in ["/run/current-system/sw/bin/bash", "/bin/bash", "/bin/sh"] {
        let p = Path::new(candidate);
        if p.is_file() {
            return p.to_path_buf();
        }
    }
    PathBuf::from("/bin/sh")
}
