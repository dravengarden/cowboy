//! Wire projection of the SDK's signed, bounded matcher grammar. The same
//! segment implementation validates and captures variables for actual reads.

use super::*;
pub(in crate::server) use cowboy_plugin_sdk::ReviewVarClass as VarClass;
use cowboy_plugin_sdk::{ReviewRecognizerKind, ReviewRecognizerSpec};

pub const CLIENT_MESSAGE_SCAN_CAP_BYTES: usize = 64 * 1024;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct DeclarativeRecognizer {
    pub plugin_id: String,
    #[serde(flatten)]
    pub spec: ReviewRecognizerSpec,
}

impl DeclarativeRecognizer {
    pub fn new(plugin_id: &str, spec: ReviewRecognizerSpec) -> Self {
        Self {
            plugin_id: plugin_id.into(),
            spec,
        }
    }

    pub fn capture<'a>(&'a self, input: &'a str) -> Option<HashMap<&'a str, &'a str>> {
        let input = match self.spec.kind {
            ReviewRecognizerKind::WorkspacePath => clean_path(input).then_some(input)?,
            ReviewRecognizerKind::Uri => uri_parts(input, self.spec.scheme.as_deref()?)?,
        };
        let mut parts = input.split('/');
        let mut values = HashMap::new();
        for segment in &self.spec.segments {
            if let Some((name, value)) = segment.capture(parts.next()?)?
                && values.insert(name, value).is_some()
            {
                return None;
            }
        }
        parts.next().is_none().then_some(values)
    }

    pub fn matches(&self, input: &str) -> bool {
        self.capture(input).is_some()
    }
}

/// Recognize the exact declared segments, not decoded or normalized traversal.
/// Query strings and fragments are presentation context, never RPC parameters.
pub(super) fn uri_parts<'a>(input: &'a str, scheme: &str) -> Option<&'a str> {
    let rest = input.strip_prefix(scheme)?.strip_prefix("://")?;
    Some(rest.split(['?', '#']).next()?.trim_end_matches('/'))
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RecognizerMatch<'a> {
    Plugin(&'a DeclarativeRecognizer),
    CoreWorkspaceFallback,
    Conflict(Vec<String>),
    None,
}

/// Specific active Plugin matchers take precedence over Core's generic
/// workspace path. Distinct matching Plugins require explicit disambiguation.
pub fn resolve_recognizers<'a>(
    recognizers: &'a [DeclarativeRecognizer],
    input: &str,
) -> RecognizerMatch<'a> {
    let mut first = None;
    let mut plugins = Vec::new();
    for recognizer in recognizers.iter().filter(|r| r.matches(input)) {
        first.get_or_insert(recognizer);
        if !plugins.contains(&recognizer.plugin_id) {
            plugins.push(recognizer.plugin_id.clone());
        }
    }
    if plugins.len() > 1 {
        plugins.sort();
        return RecognizerMatch::Conflict(plugins);
    }
    if let Some(first) = first {
        RecognizerMatch::Plugin(first)
    } else if clean_path(input) {
        RecognizerMatch::CoreWorkspaceFallback
    } else {
        RecognizerMatch::None
    }
}

#[cfg(test)]
pub fn validate_plugin_recognizers(recognizers: &[DeclarativeRecognizer]) -> Result<()> {
    let mut per_plugin: HashMap<&str, usize> = HashMap::new();
    for recognizer in recognizers {
        recognizer
            .spec
            .validate()
            .map_err(|_| Failure::invalid("Invalid review recognizer"))?;
        let count = per_plugin.entry(recognizer.plugin_id.as_str()).or_default();
        *count += 1;
        if *count > cowboy_plugin_sdk::MAX_REVIEW_RECOGNIZERS {
            return Err(Failure::invalid(
                "Plugin exceeds maximum declarative recognizer count",
            ));
        }
    }
    Ok(())
}
