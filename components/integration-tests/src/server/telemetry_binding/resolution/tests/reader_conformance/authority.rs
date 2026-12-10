//! Scratch-only authority for the privileged immutable telemetry reader run.
use super::*;
use std::os::unix::fs::MetadataExt as _;

const PROFILE_PARENT: &str = "/nix/var/nix/profiles/columbus-components";
const FLOOR_PARENT: &str = "/var/lib/hawk-component-deployments/cowboy-machine";

pub(super) struct Authority {
    root: PathBuf,
}

impl Authority {
    pub(super) fn isolated() -> Result<Option<Self>> {
        manifest::require_loopback()?;
        if !rustix::process::geteuid().is_root() {
            return Ok(None);
        }
        let root = PathBuf::from(std::env::var("MATRIX_TEST_READER_AUTHORITY")?);
        ensure!(
            root.is_absolute() && root.canonicalize()? == root,
            "private authority root required"
        );
        let metadata = std::fs::metadata(&root)?;
        ensure!(metadata.uid() == 0 && metadata.mode() & 0o777 == 0o700);
        // Never write to either fixed production path. Verify both are views
        // of our private directories, installed by the privileged launcher.
        for (dir, target) in [("profiles", PROFILE_PARENT), ("floors", FLOOR_PARENT)] {
            let scratch = std::fs::symlink_metadata(root.join(dir))?;
            let mounted = std::fs::symlink_metadata(target)?;
            ensure!(scratch.is_dir() && scratch.uid() == 0 && scratch.mode() & 0o022 == 0);
            ensure!(
                (scratch.dev(), scratch.ino()) == (mounted.dev(), mounted.ino()),
                "private writer authority mount required"
            );
        }
        Ok(Some(Self { root }))
    }

    pub(super) fn select(
        &self,
        artifact: &Artifact,
        reader: &Artifact,
        state: &Path,
    ) -> Result<()> {
        ensure!(artifact.writer_host() && !reader.writer_host() && reader.lane == Lane::Machine);
        let profile = self.root.join("profiles/cowboy-machine");
        if profile.symlink_metadata().is_ok() {
            std::fs::remove_file(&profile)?;
        }
        std::os::unix::fs::symlink(&artifact.release, profile)?;
        for (dataset, name) in [
            ("session-deletions", "session-deletion-reader-floor.json"),
            (
                "session-incarnations",
                "session-incarnation-reader-floor.json",
            ),
        ] {
            let path = self.root.join("floors").join(name);
            if path.symlink_metadata().is_ok() {
                std::fs::remove_file(&path)?;
            }
            probe::private_write(
                &path,
                &serde_json::to_vec(&serde_json::json!({
                    "schema": 1, "machine": fixtures::MACHINE,
                    "dataset": state.join("machine").join(dataset),
                    "readerSchema": 1, "release": reader.release, "revision": reader.revision(),
                }))?,
            )?;
        }
        Ok(())
    }
}

#[test]
fn authority_selection_is_bound_to_scratch_machine_and_reader() {
    let root = tempfile::tempdir().unwrap();
    for dir in ["profiles", "floors"] {
        std::fs::create_dir(root.path().join(dir)).unwrap();
    }
    let authority = Authority {
        root: root.path().into(),
    };
    let writer = Artifact::test_artifact(Lane::Machine, Role::Active, true);
    let reader = Artifact::test_artifact(Lane::Machine, Role::Cold, false);
    for state in ["first", "second"] {
        let state = root.path().join(state);
        authority.select(&writer, &reader, &state).unwrap();
        assert_eq!(
            std::fs::read_link(root.path().join("profiles/cowboy-machine")).unwrap(),
            writer.release
        );
        for (dataset, file) in [
            ("session-deletions", "session-deletion-reader-floor.json"),
            (
                "session-incarnations",
                "session-incarnation-reader-floor.json",
            ),
        ] {
            let path = root.path().join("floors").join(file);
            let floor: serde_json::Value =
                serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
            assert_eq!(
                floor["dataset"],
                state.join("machine").join(dataset).to_str().unwrap()
            );
            assert_eq!(floor["machine"], fixtures::MACHINE);
            assert_eq!(floor["release"], reader.release.to_str().unwrap());
            assert_eq!(floor["revision"], reader.revision());
            let metadata = std::fs::metadata(path).unwrap();
            assert_eq!(metadata.uid(), rustix::process::geteuid().as_raw());
            assert_eq!(metadata.mode() & 0o777, 0o600);
        }
    }
}
