//! Read-only external snapshots. A recognized URI can select only an active
//! WorkspaceExtension's declared detail view on a configured worktree remote.

use super::resources::{ActiveReviews, DeclarativeRecognizer, PluginResourceRef, ResolvedResource};
use super::source::{Live, Observation, Source, bounded_text, display_title};
use super::*;
use crate::workspace_extensions::{
    Extension, Identity, Operation, Remote, Request, Resource, Response as ExtensionResponse,
};
use cowboy_plugin_sdk::{ReviewRecognizerKind, ReviewVarClass};
use spec_review::read::{observe_session, verify_session};

struct Target<'a> {
    recognizer: &'a DeclarativeRecognizer,
    uri: &'a str,
    host: &'a str,
    owner: &'a str,
    repo: &'a str,
    id: &'a str,
    view: &'a str,
}

impl<'a> Target<'a> {
    fn parse(recognizer: &'a DeclarativeRecognizer, uri: &'a str) -> Option<Self> {
        if recognizer.spec.kind != ReviewRecognizerKind::Uri
            || recognizer.spec.scheme.as_deref() != Some("https")
        {
            return None;
        }
        let values = recognizer.capture(uri)?;
        let uri = uri.split(['?', '#']).next()?.trim_end_matches('/');
        let host = uri.strip_prefix("https://")?.split('/').next()?;
        let parsed = url::Url::parse(uri).ok()?;
        if parsed.as_str() != uri
            || parsed.host_str() != Some(host)
            || !parsed.username().is_empty()
            || parsed.password().is_some()
            || parsed.port().is_some()
        {
            return None;
        }
        let owner = *values.get("owner")?;
        let repo = *values.get("repo")?;
        let id = *values.get("id")?;
        if !ReviewVarClass::HostLabel.matches(host)
            || !ReviewVarClass::RepoSegment.matches(owner)
            || !ReviewVarClass::RepoSegment.matches(repo)
            || id.len() > 24
            || !ReviewVarClass::Uint.matches(id)
        {
            return None;
        }
        Some(Self {
            recognizer,
            uri,
            host,
            owner,
            repo,
            id,
            view: recognizer.spec.view_id.as_deref()?,
        })
    }

    fn resource_ref(&self) -> PluginResourceRef {
        PluginResourceRef {
            plugin_id: self.recognizer.plugin_id.clone(),
            kind: self.recognizer.spec.resource_kind.clone(),
            uri: self.uri.into(),
            key: format!(
                "{}/{}/{}:{}/{}",
                self.host,
                self.owner.to_ascii_lowercase(),
                self.repo.to_ascii_lowercase(),
                self.view,
                self.id
            ),
        }
    }

    fn remote<'r>(&self, remotes: &'r [Remote]) -> Result<&'r Remote> {
        remotes
            .iter()
            .filter(|remote| {
                remote.host.eq_ignore_ascii_case(self.host)
                    && remote.owner.eq_ignore_ascii_case(self.owner)
                    && remote.repository.eq_ignore_ascii_case(self.repo)
                    && ReviewVarClass::RepoSegment.matches(&remote.name)
                    && remotes
                        .iter()
                        .filter(|other| other.name == remote.name)
                        .count()
                        == 1
            })
            .min_by_key(|remote| (remote.name != "origin", remote.name.as_str()))
            .ok_or_else(|| {
                Failure::invalid("Resource repository does not match a configured workspace remote")
            })
    }

    fn canonical_uri(&self, item: &Resource) -> Result<String> {
        // Read resolves the *name* again on the Machine. Refuse a changed
        // remote (or detail from another view/item) instead of attributing
        // its bytes to this URI. An absent provider URL cannot prove identity.
        let uri = item
            .url
            .as_deref()
            .and_then(|url| {
                (url.len() <= 2048 && !url.chars().any(char::is_control))
                    .then(|| Target::parse(self.recognizer, url))
                    .flatten()
            })
            .filter(|observed| {
                item.id == self.id
                    && observed.id == self.id
                    && observed.uri.eq_ignore_ascii_case(self.uri)
            })
            .ok_or_else(|| {
                Failure::conflict("Workspace resource identity changed or could not be verified")
            })?;
        Ok(uri.uri.to_owned())
    }
}

pub(super) fn resource_ref(
    recognizer: &DeclarativeRecognizer,
    uri: &str,
) -> Result<PluginResourceRef> {
    Target::parse(recognizer, uri)
        .map(|target| target.resource_ref())
        .ok_or_else(|| Failure::invalid("Review URI has no valid repository detail binding"))
}

fn active_target<'a>(
    active: &'a ActiveReviews,
    resource: &'a PluginResourceRef,
) -> Result<(Target<'a>, &'a Identity)> {
    let ResolvedResource::Plugin(resolved) =
        resources::resolve_resource_uri(active, &resource.uri)?
    else {
        return Err(Failure::unavailable("Resource review plugin is not active"));
    };
    if &resolved != resource {
        return Err(Failure::conflict(
            "Resource review plugin or binding changed",
        ));
    }
    let resources::RecognizerMatch::Plugin(recognizer) =
        resources::resolve_recognizers(&active.recognizers, &resource.uri)
    else {
        return Err(Failure::unavailable("Resource review plugin is not active"));
    };
    let identity = active
        .workspace(&resource.plugin_id)
        .ok_or_else(|| Failure::unavailable("Workspace extension unavailable"))?;
    let target = Target::parse(recognizer, &resource.uri)
        .ok_or_else(|| Failure::invalid("Invalid repository detail binding"))?;
    Ok((target, identity))
}

fn verify_extension(extensions: &[Extension], identity: &Identity, view: &str) -> Result<()> {
    if extensions.iter().any(|extension| {
        extension.identity == *identity
            && extension.available
            && extension.views.iter().any(|v| v.id == view)
    }) {
        Ok(())
    } else {
        Err(Failure::unavailable(
            "Workspace extension generation or detail view unavailable",
        ))
    }
}

async fn request(
    state: &AppState,
    context: &super::super::ResolvedCodeContext,
    operation: Operation,
) -> Result<ExtensionResponse> {
    let super::super::CodeReadScope::Session(scope) = &context.scope else {
        return Err(Failure::denied());
    };
    let connection = scope
        .connection()
        .ok_or_else(|| Failure::unavailable("Workspace extension Machine unavailable"))?;
    if !super::super::code_reads::session::current(&state.hub, &state.machine_control, scope) {
        return Err(Failure::conflict("Workspace resource scope changed"));
    }
    let payload = serde_json::to_value(Request {
        root: context.cwd.clone(),
        operation,
    })
    .map_err(|_| Failure::invalid("Invalid workspace extension request"))?;
    let value = state
        .machine_control
        .adapter_request_on_connection(connection, "workspace-extension", payload)
        .await
        .map_err(|_| Failure::unavailable("Workspace extension read unavailable"))?;
    serde_json::from_value(value)
        .map_err(|_| Failure::unavailable("Invalid workspace extension reply"))
}

async fn snapshot(
    state: &AppState,
    context: &super::super::ResolvedCodeContext,
    target: &Target<'_>,
    identity: &Identity,
) -> Result<Resource> {
    let ExtensionResponse::Inventory {
        extensions,
        remotes,
    } = request(state, context, Operation::Inventory).await?
    else {
        return Err(Failure::unavailable(
            "Workspace extension inventory unavailable",
        ));
    };
    verify_extension(&extensions, identity, target.view)?;
    let remote = target.remote(&remotes)?;
    let operation = Operation::Read {
        identity: identity.clone(),
        remote: remote.name.clone(),
        view: target.view.into(),
        item: Some(target.id.into()),
        filter: None,
        page: 1,
        review: None,
        discovery: None,
    };
    match request(state, context, operation).await? {
        ExtensionResponse::Detail { item } => Ok(item),
        _ => Err(Failure::unavailable(
            "Workspace resource detail unavailable",
        )),
    }
}

/// Escape metadata cells as plain inline text. Only the bounded resource body
/// is Markdown supplied by the remote; it is document content, not an action.
fn inline_text(text: &str) -> String {
    let mut result = String::new();
    for ch in text.chars() {
        match ch {
            ch if ch.is_control() => result.push(' '),
            '&' => result.push_str("&amp;"),
            '<' => result.push_str("&lt;"),
            '>' => result.push_str("&gt;"),
            '\\' | '|' | '`' | '*' | '_' | '[' | ']' | '~' | '#' => {
                result.push('\\');
                result.push(ch);
            }
            _ => result.push(ch),
        }
    }
    result
}

fn markdown(item: &Resource, uri: &str) -> (String, bool) {
    let title = display_title(&item.title);
    let state = inline_text(item.state.as_deref().unwrap_or("Unknown"));
    let mut text = format!(
        "# {}\n\nURL: <{uri}>\n\nState: {state}\n\n| Metadata | Value |\n| --- | --- |\n",
        inline_text(&title)
    );
    if let Some(updated) = &item.updated_at {
        text.push_str(&format!("| Updated | {} |\n", inline_text(updated)));
    }
    let mut rows: Vec<_> = item.metadata.iter().collect();
    rows.sort_by(|a, b| (&a.label, &a.value).cmp(&(&b.label, &b.value)));
    for row in rows {
        text.push_str(&format!(
            "| {} | {} |\n",
            inline_text(&row.label),
            inline_text(&row.value)
        ));
    }
    text.push_str("\n## Body\n\n");
    text.push_str(item.body.as_deref().unwrap_or(""));
    let (text, truncated) = bounded_text(text);
    (text, truncated || item.body_truncated)
}

pub(super) async fn capture(
    state: &AppState,
    meta: &SessionMeta,
    source: &mut Source,
) -> Result<Live> {
    let resource = source
        .resource
        .as_mut()
        .ok_or_else(|| Failure::invalid("Missing resource identity"))?;
    let owner = meta.owner_user_id.as_deref().ok_or_else(Failure::denied)?;
    // No Machine read at all for an inactive or unverified resource.
    let active = resources::for_session(&state.code, &state.plugin_catalog, &meta.id).await;
    let (target, identity) = active_target(&active, resource)?;
    let context = observe_session(&state.code, owner, &meta.id).await?;
    let super::super::CodeReadScope::Session(scope) = &context.scope else {
        return Err(Failure::denied());
    };
    let machine = scope.session().machine_id();
    let current = resources::for_machine(&state.code, &state.plugin_catalog, machine).await;
    if active_target(&current, resource)?.1 != identity {
        return Err(Failure::conflict("Workspace extension generation changed"));
    }
    let item = snapshot(state, &context, &target, identity).await?;
    let uri = target.canonical_uri(&item)?;
    let current = resources::for_machine(&state.code, &state.plugin_catalog, machine).await;
    if active_target(&current, resource)?.1 != identity {
        return Err(Failure::conflict("Workspace extension or scope changed"));
    }
    verify_session(&state.code, &context).await?;
    let (text, truncated) = markdown(&item, &uri);
    resource.uri = uri;
    Ok(Live {
        text,
        truncated,
        spec: None,
        title: display_title(&item.title),
        revision: PinnedDocRevision {
            machine_id: Some(machine.to_owned()),
            revision_label: source
                .revision_label
                .clone()
                .unwrap_or_else(|| "Remote resource".into()),
            ..Default::default()
        },
    })
}

pub(super) async fn observe(
    state: &AppState,
    doc: &SessionPinnedDoc,
    session: &str,
) -> Observation {
    let mut source = Source::from_doc(doc);
    let current = match super::session(state, &doc.owner_user_id, session) {
        Ok(meta) => meta,
        Err(error) => return Observation::Unavailable(error.message.into()),
    };
    match capture(state, &current, &mut source).await {
        Ok(live) => Observation::Live(Box::new(live)),
        Err(error) => Observation::Unavailable(error.message.into()),
    }
}

pub(super) fn source_is_active(active: &ActiveReviews, doc: &SessionPinnedDoc) -> bool {
    Source::from_doc(doc)
        .resource
        .is_some_and(|resource| active_target(active, &resource).is_ok())
}
