//! A file pin follows its originating Session's physical read scope. Neither
//! the Controller checkout nor an advertised stable workspace can substitute
//! for an offline Machine or a replaced root.

use super::resources::{self, ReviewDriver};
use super::source::{Live, Observation, Source, display_title};
use super::*;
use spec_review::{
    bundle, history,
    model::{Bundle, change_dir, change_id},
    read::{ReadError, Reader, observe_session, verify_session},
};
use std::time::Duration;

#[derive(Clone, Debug, Default, Serialize)]
pub struct Provenance {
    pub machine_id: Option<String>,
    pub branch: Option<String>,
    pub head_sha: Option<String>,
}

impl Provenance {
    fn new(machine_id: String) -> Self {
        Self {
            machine_id: Some(machine_id),
            ..Default::default()
        }
    }

    pub fn from_doc(doc: &SessionPinnedDoc) -> Self {
        Self {
            machine_id: doc.machine_id.clone(),
            branch: doc.branch.clone(),
            head_sha: doc.worktree_head_sha.clone(),
        }
    }

    pub fn from_revision(revision: &PinnedDocRevision) -> Self {
        Self {
            machine_id: revision.machine_id.clone(),
            branch: revision.branch.clone(),
            head_sha: revision.worktree_head_sha.clone(),
        }
    }
}

async fn provenance(
    reader: &Reader<'_>,
    machine_id: String,
) -> std::result::Result<Provenance, ReadError> {
    let mut provenance = Provenance::new(machine_id);
    match reader.repository(None).await {
        Ok(repository) => {
            if let Some(worktree) = repository.worktrees.iter().find(|tree| tree.current) {
                provenance.branch = worktree
                    .branch
                    .as_deref()
                    .map(|name| name.strip_prefix("refs/heads/").unwrap_or(name).to_owned());
                provenance.head_sha.clone_from(&worktree.head);
            }
            if let Some(target) = repository.target {
                provenance.branch = target.branch.or(provenance.branch);
                provenance.head_sha = target.head.or(provenance.head_sha);
            }
        }
        Err(ReadError::NotRepository) => {}
        Err(error) => return Err(error),
    }
    Ok(provenance)
}

async fn resolve_path(reader: &Reader<'_>, source: &mut Source) -> Result<String> {
    let path = match &source.path {
        Some(path) => path.clone(),
        None => {
            let id = source
                .change_id
                .as_deref()
                .ok_or_else(|| Failure::invalid("Missing change ID"))?;
            let page = reader.directory("specs/changes").await?;
            let mut matched = page
                .entries
                .iter()
                .filter(|entry| entry.is_directory && change_id(&entry.path) == Some(id));
            let path = matched
                .next()
                .map(|entry| format!("{}/spec.md", entry.path))
                .ok_or_else(Failure::not_found)?;
            if matched.next().is_some() {
                return Err(Failure::conflict(
                    "Multiple Vasco change directories use this ID",
                ));
            }
            path
        }
    };
    source.path = Some(path.clone());
    if source.kind == PinnedDocSourceKind::VascoSpec {
        source.change_id = change_dir(&path).and_then(change_id).map(str::to_owned);
    }
    Ok(path)
}

async fn live_file(
    reader: &Reader<'_>,
    session: &str,
    machine_id: String,
    source: &Source,
    path: String,
    validate_scope: bool,
) -> std::result::Result<Live, ReadError> {
    let spec = source.kind == PinnedDocSourceKind::VascoSpec;
    let (snapshot, file) = if spec {
        let (spec, snapshot) = bundle::pinned_spec_file(
            reader,
            &spec_review::shared_service().vasco,
            session,
            path.clone(),
            validate_scope,
        )
        .await?;
        (snapshot, Some(spec))
    } else {
        (reader.pinned_text(&path).await?, None)
    };
    // Observe branch and HEAD while still bound to the same file revision.
    let observed = provenance(reader, machine_id).await.map_err(|error| {
        if error == ReadError::NotFound {
            ReadError::Changed
        } else {
            error
        }
    })?;
    reader.verify_text(&path, &snapshot).await?;
    let (text, truncated) = (snapshot.text, snapshot.truncated);
    let title = file
        .as_ref()
        .and_then(|spec| spec.spec_meta.as_ref())
        .and_then(|meta| meta["title"].as_str())
        .map(display_title)
        .unwrap_or_else(|| display_title(path.rsplit('/').next().unwrap_or(&path)));
    let revision = PinnedDocRevision {
        machine_id: observed.machine_id,
        branch: observed.branch,
        worktree_head_sha: observed.head_sha,
        revision_label: source
            .revision_label
            .clone()
            .unwrap_or_else(|| "Working tree".into()),
        spec_digest: file.as_ref().and_then(|spec| spec.digest.clone()),
        ..Default::default()
    };
    Ok(Live {
        text,
        truncated,
        spec: file,
        title,
        revision,
    })
}

pub(super) async fn capture(
    state: &AppState,
    meta: &SessionMeta,
    source: &mut Source,
) -> Result<Live> {
    let owner = meta.owner_user_id.as_deref().ok_or_else(Failure::denied)?;
    let context = observe_session(&state.code, owner, &meta.id).await?;
    let reader = Reader::new(&state.code, &context)?;
    let machine = machine_of(&context)?;
    let driver = if source.kind == PinnedDocSourceKind::VascoSpec {
        let active = resources::for_machine(&state.code, &state.plugin_catalog, &machine).await;
        Some(active.spec_driver(source.path.as_deref())?.clone())
    } else {
        None
    };
    let path = resolve_path(&reader, source).await?;
    require_current_driver(state, &machine, &path, driver.as_ref()).await?;
    let live = live_file(
        &reader,
        &meta.id,
        machine.clone(),
        source,
        path.clone(),
        true,
    )
    .await;
    require_current_driver(state, &machine, &path, driver.as_ref()).await?;
    verify_session(&state.code, &context).await?;
    Ok(live?)
}

async fn require_current_driver(
    state: &AppState,
    machine: &str,
    path: &str,
    driver: Option<&ReviewDriver>,
) -> Result<()> {
    if let Some(driver) = driver {
        let active = resources::for_machine(&state.code, &state.plugin_catalog, machine).await;
        if active.spec_driver(Some(path))? != driver {
            return Err(Failure::conflict("Spec review driver changed"));
        }
    }
    Ok(())
}

fn machine_of(context: &super::super::ResolvedCodeContext) -> Result<String> {
    match &context.scope {
        super::super::CodeReadScope::Session(scope) => Ok(scope.session().machine_id().into()),
        _ => Err(Failure::denied()),
    }
}

pub(super) async fn observe(
    state: &AppState,
    doc: &SessionPinnedDoc,
    session: &str,
) -> Observation {
    match observe_inner(state, doc, session).await {
        Ok(value) => value,
        Err(error) => {
            // The durable, previously verified close receipt survives worktree
            // GC. A fresh failure without that evidence is NEVER removal.
            if let Some(commit) = &doc.closed_commit_sha {
                Observation::Closed {
                    commit: commit.clone(),
                    targets: Vec::new(),
                    diagnostic: Some(error),
                }
            } else {
                Observation::Unavailable(error)
            }
        }
    }
}

async fn observe_inner(
    state: &AppState,
    doc: &SessionPinnedDoc,
    session: &str,
) -> std::result::Result<Observation, String> {
    let context = observe_session(&state.code, &doc.owner_user_id, session)
        .await
        .map_err(ReadError::message)?;
    let reader = Reader::new(&state.code, &context).map_err(ReadError::message)?;
    let machine = machine_of(&context).map_err(|error| error.message)?;
    let source = Source::from_doc(doc);
    let path = source
        .path
        .as_ref()
        .ok_or("Pinned workspace path is missing")?;
    let driver = if doc.source_kind == PinnedDocSourceKind::VascoSpec {
        let active = resources::for_machine(&state.code, &state.plugin_catalog, &machine).await;
        Some(
            active
                .spec_driver(Some(path))
                .map_err(|error| error.message)?
                .clone(),
        )
    } else {
        None
    };
    let live = live_file(
        &reader,
        session,
        machine.clone(),
        &source,
        path.clone(),
        false,
    )
    .await;
    let result = match live {
        Ok(live) => Observation::Live(Box::new(live)),
        Err(ReadError::NotFound) if doc.source_kind == PinnedDocSourceKind::VascoSpec => {
            require_current_driver(state, &machine, path, driver.as_ref())
                .await
                .map_err(|error| error.message)?;
            closed_or_removed(&reader, doc, session, path).await?
        }
        Err(ReadError::NotFound) => Observation::Missing,
        Err(error) => return Err(error.message().into()),
    };
    if matches!(result, Observation::Missing | Observation::Closed { .. }) {
        reader
            .verify_missing(path)
            .await
            .map_err(ReadError::message)?;
    }
    require_current_driver(state, &machine, path, driver.as_ref())
        .await
        .map_err(|error| error.message)?;
    verify_session(&state.code, &context)
        .await
        .map_err(ReadError::message)?;
    Ok(result)
}

async fn closed_or_removed(
    reader: &Reader<'_>,
    doc: &SessionPinnedDoc,
    session: &str,
    path: &str,
) -> std::result::Result<Observation, String> {
    let Some(id) = &doc.change_id else {
        return Ok(Observation::Missing);
    };
    let lookup = async {
        match &doc.closed_commit_sha {
            Some(sha) => history::snapshot_at(reader, id, sha).await.map(Some),
            None => {
                let before = history_head(reader).await?;
                let archive = history::closed_snapshot(reader, id, before.as_deref()).await?;
                if history_head(reader).await? != before {
                    return Err(ReadError::Changed.message().into());
                }
                Ok(archive)
            }
        }
    };
    let Some(archive) = tokio::time::timeout(Duration::from_secs(10), lookup)
        .await
        .map_err(|_| "Closing commit lookup timed out")??
    else {
        return Ok(Observation::Missing);
    };
    let mut bundle = Bundle::default();
    let dir = change_dir(path).ok_or("Invalid closed spec path")?;
    bundle
        .files
        .insert(format!("{dir}/spec.md"), archive.spec_md);
    bundle
        .files
        .insert(format!("{dir}/spec.ts"), archive.spec_ts);
    let evaluated = spec_review::shared_service()
        .vasco
        .evaluate(session, Some(&archive.commit_sha), &bundle)
        .await;
    let (targets, diagnostic) = match evaluated {
        Ok(evaluation) => {
            let targets = evaluation
                .status
                .iter()
                .find(|change| &change.id == id)
                .map(|change| change.targets.clone())
                .unwrap_or_default();
            (targets, None)
        }
        Err(error) => (Vec::new(), Some(error.into())),
    };
    Ok(Observation::Closed {
        commit: archive.commit_sha,
        targets,
        diagnostic,
    })
}

async fn history_head(reader: &Reader<'_>) -> std::result::Result<Option<String>, String> {
    match reader.changes(None).await {
        Ok(changes) => Ok(changes.head),
        Err(ReadError::NotRepository) => Ok(None),
        Err(error) => Err(error.message().into()),
    }
}
