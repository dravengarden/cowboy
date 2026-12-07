//! Transition wiring only. Callers name both control-plane variables
//! explicitly: never translate an entire environment (Zion and its legacy
//! Matrix memory bindings have an independent namespace).

use std::ffi::OsString;

/// Select the environment variable for a Clap argument. An explicitly set
/// Matrix value (even an empty or invalid one) wins; parsing must diagnose it
/// rather than quietly falling back to an older value.
pub fn env_name(matrix: &'static str, cowboy: &'static str) -> &'static str {
    if std::env::var_os(matrix).is_some() || std::env::var_os(cowboy).is_none() {
        matrix
    } else {
        cowboy
    }
}

/// Read the same pair for configuration consumers outside Clap.
pub fn env_os(matrix: &str, cowboy: &str) -> Option<OsString> {
    std::env::var_os(matrix).or_else(|| std::env::var_os(cowboy))
}

#[cfg(feature = "full")]
mod sqlite {
    use std::path::Path;

    /// Infer a database only when the selected state directory already has
    /// one. Never create a competing empty database or search another root.
    /// If both names exist, an explicit database URL is required.
    pub fn existing_url(root: &Path) -> anyhow::Result<Option<String>> {
        use anyhow::Context as _;
        let mut found = None;
        for name in ["matrix.sqlite3", "cowboy.sqlite3"] {
            let path = root.join(name);
            let metadata = match std::fs::symlink_metadata(&path) {
                Ok(metadata) => metadata,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
                Err(error) => {
                    return Err(error).with_context(|| format!("checking {}", path.display()));
                }
            };
            anyhow::ensure!(
                metadata.is_file(),
                "{} is not a regular database file; supply --database-url explicitly",
                path.display()
            );
            anyhow::ensure!(
                found.is_none(),
                "both matrix.sqlite3 and cowboy.sqlite3 exist in {}; supply --database-url explicitly",
                root.display()
            );
            found = Some(path);
        }
        found
            .map(|path| {
                // Resolve the actual selected file (including parent
                // directory symlinks) before constructing the SQLx URL.
                let path = std::fs::canonicalize(&path)
                    .with_context(|| format!("resolving {}", path.display()))?;
                // SQLx percent-decodes the database path, not a URL authority.
                // Encode path segments so ? and % in a directory name are
                // not interpreted as connection options or an escape.
                let path = url::Url::from_file_path(&path)
                    .map_err(|()| anyhow::anyhow!("SQLite database path is not a file URL"))?;
                Ok(format!("sqlite://{}", path.path()))
            })
            .transpose()
    }
}

#[cfg(feature = "full")]
pub use sqlite::existing_url as existing_sqlite_url;
