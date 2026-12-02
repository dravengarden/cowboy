//! Root-anchored safe directory capture for Automation context bundles
//! (`docs/automations.md` §2.2).
//!
//! Uses `openat2(RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS | RESOLVE_NO_XDEV)` on
//! Linux with `O_NONBLOCK`, `S_ISREG`, and `nlink == 1` checks so symlinks,
//! hard links, FIFOs, sockets, and same-device bind mounts cannot smuggle files
//! from outside the approved context directory.

use std::collections::BTreeMap;
use std::io::Read as _;
use std::path::Path;

use anyhow::{Context as _, Result, bail, ensure};
use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};

use super::spec::{AutomationSpecV1, ValidationPolicy, parse_jsonc};
use super::{
    MAX_AUTOMATION_JSONC_BYTES, MAX_CONTEXT_BUNDLE_BYTES, MAX_CONTEXT_FILES, MAX_PROMPT_FILE_BYTES,
    sha256_prefixed,
};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CapturedContextBundle {
    pub spec: AutomationSpecV1,
    pub canonical_config_json: String,
    pub prompt_text: String,
    /// Relative path -> UTF-8 regular file content for every file in the
    /// non-`state/` context tree (`<= 512 KiB` combined).
    pub files: BTreeMap<String, String>,
    /// Relative path -> `sha256:<hex>` digest.
    pub pinned_files: BTreeMap<String, String>,
    pub definition_digest: String,
    pub context_tree_digest: String,
    pub bundle_bytes: usize,
}

/// Capture and validate an automation context directory without executing any
/// user code.
pub fn capture_context_dir(dir: &Path, policy: ValidationPolicy) -> Result<CapturedContextBundle> {
    let files = read_regular_tree_confined(dir)?;
    let raw_jsonc = files
        .get("automation.jsonc")
        .context("automation directory is missing required `automation.jsonc`")?;
    ensure!(
        raw_jsonc.len() <= MAX_AUTOMATION_JSONC_BYTES,
        "automation.jsonc exceeds {MAX_AUTOMATION_JSONC_BYTES} bytes"
    );
    let spec = parse_jsonc(raw_jsonc)?;
    let diags = spec.validate(policy);
    if !diags.is_empty() {
        let summary = diags
            .iter()
            .map(|d| format!("{}: {} ({})", d.key, d.message, d.code))
            .collect::<Vec<_>>()
            .join("; ");
        bail!("automation.jsonc validation failed: {summary}");
    }
    let prompt_text = files
        .get(&spec.prompt.file)
        .with_context(|| format!("missing declared prompt file `{}`", spec.prompt.file))?
        .clone();
    ensure!(
        prompt_text.len() <= MAX_PROMPT_FILE_BYTES,
        "prompt file `{}` exceeds {MAX_PROMPT_FILE_BYTES} bytes",
        spec.prompt.file
    );
    if let Some(pf) = &spec.preflight
        && pf.enabled
    {
        ensure!(
            files.contains_key(&pf.script),
            "missing declared preflight script `{}` inside context directory",
            pf.script
        );
    }

    let canonical_config_json = serde_json::to_string(&spec)?;
    let mut def_hasher = Sha256::new();
    def_hasher.update(b"cowboy.automation.def.v1\0");
    def_hasher.update(canonical_config_json.as_bytes());
    def_hasher.update(b"\0");
    def_hasher.update(prompt_text.as_bytes());
    let definition_digest = format_sha256(&def_hasher.finalize());

    let mut pinned_files = BTreeMap::new();
    let mut tree_hasher = Sha256::new();
    tree_hasher.update(b"cowboy.automation.tree.v1\0");
    let mut bundle_bytes = 0usize;
    for (rel, content) in &files {
        let digest = sha256_prefixed(content.as_bytes());
        tree_hasher.update(rel.as_bytes());
        tree_hasher.update(b"\0");
        tree_hasher.update(digest.as_bytes());
        tree_hasher.update(b"\n");
        pinned_files.insert(rel.clone(), digest);
        bundle_bytes = bundle_bytes.saturating_add(content.len());
    }
    let context_tree_digest = format_sha256(&tree_hasher.finalize());

    Ok(CapturedContextBundle {
        spec,
        canonical_config_json,
        prompt_text,
        files,
        pinned_files,
        definition_digest,
        context_tree_digest,
        bundle_bytes,
    })
}

fn format_sha256(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(7 + bytes.len() * 2);
    out.push_str("sha256:");
    for b in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

#[cfg(target_os = "linux")]
fn read_regular_tree_confined(root: &Path) -> Result<BTreeMap<String, String>> {
    use rustix::fs::{Mode, OFlags, ResolveFlags, fstat, open, openat2};

    let root_fd = open(
        root,
        OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC,
        Mode::empty(),
    )
    .with_context(|| format!("opening automation directory {}", root.display()))?;
    let root_meta = fstat(&root_fd).context("fstat automation root")?;
    ensure!(
        (root_meta.st_mode & libc::S_IFMT) == libc::S_IFDIR,
        "automation root is not a directory"
    );

    let mut out = BTreeMap::new();
    let mut total_bytes = 0usize;
    let mut stack: Vec<(String, std::path::PathBuf)> = vec![(String::new(), root.to_path_buf())];

    while let Some((prefix, cur_path)) = stack.pop() {
        let mut entries: Vec<String> = Vec::new();
        for entry in std::fs::read_dir(&cur_path)
            .with_context(|| format!("reading directory {}", cur_path.display()))?
        {
            let entry = entry?;
            let name = entry
                .file_name()
                .into_string()
                .map_err(|_| anyhow::anyhow!("non-UTF-8 file name in automation directory"))?;
            if prefix.is_empty() && name == "state" {
                // Mutable state directory is excluded from approval capture.
                continue;
            }
            if name.starts_with('.') {
                continue;
            }
            entries.push(name);
        }
        entries.sort();
        for name in entries {
            let rel = if prefix.is_empty() {
                name.clone()
            } else {
                format!("{prefix}/{name}")
            };
            let fd = openat2(
                &root_fd,
                rel.as_str(),
                OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::CLOEXEC,
                Mode::empty(),
                ResolveFlags::BENEATH | ResolveFlags::NO_SYMLINKS | ResolveFlags::NO_XDEV,
            )
            .with_context(|| {
                format!(
                    "confined open of `{rel}` failed (symlink, mount crossing, or escape rejected)"
                )
            })?;
            let meta = fstat(&fd).with_context(|| format!("fstat `{rel}`"))?;
            let kind = meta.st_mode & libc::S_IFMT;
            if kind == libc::S_IFDIR {
                stack.push((rel, cur_path.join(&name)));
                continue;
            }
            ensure!(
                kind == libc::S_IFREG,
                "non-regular file `{rel}` rejected in automation context directory"
            );
            ensure!(
                meta.st_nlink == 1,
                "hard-linked file `{rel}` (nlink={}) rejected in automation context directory",
                meta.st_nlink
            );
            ensure!(
                out.len() < MAX_CONTEXT_FILES,
                "automation context tree exceeds maximum {MAX_CONTEXT_FILES} files"
            );
            let remaining = MAX_CONTEXT_BUNDLE_BYTES.saturating_sub(total_bytes);
            let mut file = std::fs::File::from(fd);
            let mut buf = Vec::new();
            let read_cap = u64::try_from(remaining.saturating_add(1)).unwrap_or(u64::MAX);
            file.by_ref()
                .take(read_cap)
                .read_to_end(&mut buf)
                .with_context(|| format!("reading `{rel}`"))?;
            ensure!(
                buf.len() <= remaining,
                "automation context bundle exceeds maximum {MAX_CONTEXT_BUNDLE_BYTES} bytes"
            );
            ensure!(
                !buf.contains(&0),
                "file `{rel}` contains forbidden NUL byte"
            );
            let text = String::from_utf8(buf)
                .with_context(|| format!("file `{rel}` must be valid UTF-8"))?;
            total_bytes = total_bytes.saturating_add(text.len());
            out.insert(rel, text);
        }
    }
    Ok(out)
}

#[cfg(not(target_os = "linux"))]
fn read_regular_tree_confined(_root: &Path) -> Result<BTreeMap<String, String>> {
    bail!("confined openat2 automation capture requires Linux (docs/automations.md §2.2)")
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;
    use crate::automations::spec::starter_template;

    #[test]
    fn capture_bundles_valid_dir_excludes_state_and_rejects_symlinks_and_hardlinks() {
        let dir = tempfile::tempdir().expect("tempdir");
        for (rel, content) in starter_template("repo-audit", "weekly-audit", "hawk").unwrap() {
            std::fs::write(dir.path().join(rel), content).unwrap();
        }
        std::fs::create_dir(dir.path().join("state")).unwrap();
        std::fs::write(dir.path().join("state/seen.json"), r#"{"a":1}"#).unwrap();

        let bundle = capture_context_dir(dir.path(), ValidationPolicy::default()).expect("capture");
        assert!(bundle.files.contains_key("automation.jsonc"));
        assert!(bundle.files.contains_key("PROMPT.md"));
        assert!(!bundle.files.contains_key("state/seen.json"));
        assert!(bundle.definition_digest.starts_with("sha256:"));
        assert!(bundle.context_tree_digest.starts_with("sha256:"));

        // Symlink inside context dir must fail closed.
        std::os::unix::fs::symlink("/etc/hostname", dir.path().join("leak.txt")).unwrap();
        assert!(capture_context_dir(dir.path(), ValidationPolicy::default()).is_err());
        std::fs::remove_file(dir.path().join("leak.txt")).unwrap();

        // Hard-linked regular file (nlink > 1) must fail closed.
        let outside = tempfile::NamedTempFile::new().unwrap();
        std::fs::hard_link(outside.path(), dir.path().join("hardlink.txt")).unwrap();
        assert!(capture_context_dir(dir.path(), ValidationPolicy::default()).is_err());
    }
}
