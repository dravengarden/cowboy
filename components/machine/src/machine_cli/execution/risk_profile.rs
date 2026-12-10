use super::*;
use crate::machine_protocol::execution::{Class, ManagedRoundPreflight, Profile, ProfileStatus};
use std::io::Read as _;

const LIMIT: usize = 64 * 1024;
const FILE: &str = ".matrix/risk.toml";

fn parse(bytes: &[u8]) -> Result<Profile, &'static str> {
    if bytes.len() > LIMIT {
        return Err("profile_too_large");
    }
    let profile: Profile = toml::from_slice(bytes).map_err(|_| "invalid_toml")?;
    if profile.schema != 1 || profile.rules.len() > 64 {
        return Err("invalid_schema_or_rule_count");
    }
    for rule in &profile.rules {
        if rule.paths.len() > 64
            || rule.traits.len() > 8
            || (rule.class == Class::Critical && rule.category.is_none())
            || rule.paths.iter().any(|p| globset::Glob::new(p).is_err())
            || rule.traits.iter().any(|t| {
                t.is_empty()
                    || !t
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
            })
        {
            return Err("invalid_rule");
        }
    }
    Ok(profile)
}

fn head(root: &Path) -> Result<Option<Profile>, &'static str> {
    use rustix::fs::{Mode, OFlags, open, openat};
    let directory_flags = OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC;
    let root = open(root, directory_flags, Mode::empty()).map_err(|_| "invalid_root")?;
    let dir = match openat(&root, ".matrix", directory_flags, Mode::empty()) {
        Ok(dir) => dir,
        Err(rustix::io::Errno::NOENT) => return Ok(None),
        Err(_) => return Err("invalid_profile_directory"),
    };
    let file = match openat(
        &dir,
        "risk.toml",
        OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::CLOEXEC,
        Mode::empty(),
    ) {
        Ok(file) => std::fs::File::from(file),
        Err(rustix::io::Errno::NOENT) => return Ok(None),
        Err(_) => return Err("invalid_profile_file"),
    };
    if !file
        .metadata()
        .map_err(|_| "invalid_profile_file")?
        .is_file()
    {
        return Err("invalid_profile_file");
    }
    let mut bytes = Vec::new();
    file.take((LIMIT + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| "profile_unreadable")?;
    parse(&bytes).map(Some)
}

async fn git(root: &Path, args: &[&str], limit: usize) -> Result<(Vec<u8>, bool), &'static str> {
    let mut command = tokio::process::Command::new("git");
    command.env_clear();
    for key in ["PATH", "HOME"] {
        if let Some(value) = std::env::var_os(key) {
            command.env(key, value);
        }
    }
    let mut child = command
        .current_dir(root)
        .args([
            "-c",
            "core.fsmonitor=false",
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "diff.autoRefreshIndex=false",
        ])
        .args(args)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_NO_LAZY_FETCH", "1")
        .env("GIT_ALLOW_PROTOCOL", "")
        .stdin(Stdio::null())
        .kill_on_drop(true)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "git_unavailable")?;
    let mut bytes = Vec::new();
    child
        .stdout
        .take()
        .ok_or("git_unavailable")?
        .take((limit + 1) as u64)
        .read_to_end(&mut bytes)
        .await
        .map_err(|_| "git_unavailable")?;
    if bytes.len() > limit {
        return Ok((bytes, true));
    }
    if !child.wait().await.map_err(|_| "git_unavailable")?.success() {
        return Err("git_failed");
    }
    Ok((bytes, false))
}

async fn base_profile(root: &Path, base: &str) -> Result<Option<Profile>, &'static str> {
    let (entry, _) = git(root, &["ls-tree", base, "--", FILE], LIMIT).await?;
    if entry.is_empty() {
        return Ok(None);
    }
    if !entry.starts_with(b"100644 blob ") && !entry.starts_with(b"100755 blob ") {
        return Err("invalid_base_file");
    }
    let (bytes, _) = git(root, &["show", &format!("{base}:{FILE}")], LIMIT).await?;
    parse(&bytes).map(Some)
}

async fn inspect(root: &Path, base: Option<&str>) -> Response {
    let head = head(root);
    let mut paths = std::collections::BTreeSet::new();
    let mut truncated = false;
    let base = if let Some(base) = base {
        for args in [
            vec!["diff", "--no-renames", "--name-only", "-z", base, "--"],
            vec!["ls-files", "--others", "--exclude-standard", "-z"],
        ] {
            let Ok((bytes, overflow)) = git(root, &args, 8 * 1024 * 1024).await else {
                return Response::Refused {
                    reason: Refusal::Unavailable,
                };
            };
            truncated |= overflow;
            for path in bytes.split_inclusive(|b| *b == 0) {
                let Some(path) = path.strip_suffix(&[0]) else {
                    truncated = true;
                    break;
                };
                let Ok(path) = std::str::from_utf8(path) else {
                    truncated = true;
                    continue;
                };
                if paths.len() < 2048 {
                    paths.insert(path.to_owned());
                } else if !paths.contains(path) {
                    truncated = true;
                }
            }
        }
        base_profile(root, base).await
    } else {
        Ok(None)
    };
    let error = head
        .as_ref()
        .err()
        .or(base.as_ref().err())
        .map(|s| (*s).to_owned());
    let head = head.ok().flatten();
    let base = base.ok().flatten();
    let status = if error.is_some() {
        ProfileStatus::Invalid
    } else if head.is_some() || base.is_some() {
        ProfileStatus::Present
    } else {
        ProfileStatus::Absent
    };
    Response::InspectRiskProfile {
        status,
        base,
        head,
        changed_paths: paths.into_iter().collect(),
        truncated,
        error,
    }
}

impl Manager {
    pub(super) async fn inspect_risk_profile(
        &self,
        cwd: String,
        root: Option<String>,
        base: Option<String>,
        workspaces: &[MachineWorkspace],
    ) -> Response {
        let Ok(source) = PathBuf::from(root.as_deref().unwrap_or(&cwd)).canonicalize() else {
            return Response::Refused {
                reason: Refusal::InvalidRequest,
            };
        };
        let input = ManagedRoundPreflight {
            cwd,
            root,
            base: base.clone(),
            files: vec![],
            review: false,
        };
        let sources = workspaces
            .iter()
            .map(|w| PathBuf::from(&w.canonical_path))
            .collect();
        if crate::managed_calls::snapshot::preflight(input, self.worktrees.clone(), sources)
            .await
            .is_err()
        {
            return Response::Refused {
                reason: Refusal::InvalidRequest,
            };
        }
        tokio::time::timeout(Duration::from_secs(3), inspect(&source, base.as_deref()))
            .await
            .unwrap_or(Response::Refused {
                reason: Refusal::Unavailable,
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn profile_limits() {
        assert!(parse(b"schema = 1").is_ok());
        assert!(parse(&vec![b' '; LIMIT + 1]).is_err());
        assert!(parse(b"schema = 2").is_err());
        assert!(parse(b"schema=1\n[[rule]]\npaths=['**']\nclass='critical'").is_err());
        let rules =
            "schema=1\n".to_owned() + &"[[rule]]\npaths=['**']\nclass='routine'\n".repeat(65);
        assert!(parse(rules.as_bytes()).is_err());
        for (key, count) in [("paths", 65), ("traits", 9)] {
            let values = vec!["'name'"; count].join(",");
            let rule = if key == "paths" {
                format!("schema=1\n[[rule]]\nclass='routine'\npaths=[{values}]")
            } else {
                format!("schema=1\n[[rule]]\nclass='routine'\npaths=['**']\ntraits=[{values}]")
            };
            assert!(parse(rule.as_bytes()).is_err());
        }
        assert!(parse(b"schema=1\n[[rule]]\npaths=['[']\nclass='routine'").is_err());
    }

    #[tokio::test]
    async fn absent_and_symlink() {
        let root = tempfile::tempdir().unwrap();
        assert!(matches!(
            inspect(root.path(), None).await,
            Response::InspectRiskProfile {
                status: ProfileStatus::Absent,
                ..
            }
        ));
        std::fs::create_dir(root.path().join(".matrix")).unwrap();
        std::os::unix::fs::symlink("missing", root.path().join(FILE)).unwrap();
        assert!(matches!(
            inspect(root.path(), None).await,
            Response::InspectRiskProfile {
                status: ProfileStatus::Invalid,
                ..
            }
        ));
    }
}
