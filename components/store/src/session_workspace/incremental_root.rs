use super::*;

impl CleanupWorkspace {
    /// Resolve the original, still-admitted worktree object, not a replacement
    /// at the same pathname. The caller must revalidate before any mutation.
    pub fn verified_root(&self) -> Result<PathBuf> {
        self.verify()?;
        let root = validated_cleanup_root(&self.worktree_root, &self.session_id, &self.cwd)?;
        self.verify()?;
        Ok(root)
    }
}

impl CleanupWorkspace {
    /// Identity of the retained directory object. Inode numbers are reused as
    /// soon as a directory is recreated, so a root that cannot report its
    /// creation time has no durable identity.
    pub fn root_identity(&self) -> Result<RootIdentity> {
        let metadata = self.directory.metadata()?;
        let born = metadata
            .created()
            .context("worktree root creation time is unavailable")?
            .duration_since(std::time::UNIX_EPOCH)
            .context("worktree root creation time precedes the Unix epoch")?;
        Ok(RootIdentity {
            dev: metadata.dev(),
            ino: metadata.ino(),
            birth_secs: i64::try_from(born.as_secs())?,
            birth_nanos: born.subsec_nanos(),
        })
    }
}
