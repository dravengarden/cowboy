//! Signed, data-only review declarations. Core owns the closed driver protocols,
//! authorization, resource reads, and verification; a package supplies patterns
//! and presentation data, never executable matchers or evaluators.

use std::collections::BTreeSet;

use anyhow::{Result, ensure};
use cowboy_provider_sdk::PlatformTarget;
use semver::Version;
use serde::{Deserialize, Serialize};

pub const REVIEW_EXTENSION_SCHEMA_VERSION: u16 = 1;
pub const REVIEW_EXTENSION_SDK: (u64, u64, u64) = (1, 26, 0);
pub const MAX_REVIEW_RECOGNIZERS: usize = 16;
pub const MAX_REVIEW_SEGMENTS: usize = 12;
pub const MAX_REVIEW_VAR_BYTES: usize = 128;
const MAX_NAME_OR_AFFIX_BYTES: usize = 32;
const MAX_TEMPLATE_BYTES: usize = 512;
const MAX_GUIDANCE_BYTES: usize = 4096;

pub const REVIEW_APPROVAL_PLACEHOLDERS: [&str; 5] = [
    "{{change_id}}",
    "{{digest}}",
    "{{doc_id}}",
    "{{source_session_id}}",
    "{{title}}",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReviewRecognizerKind {
    WorkspacePath,
    Uri,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReviewVarClass {
    AlnumDash,
    Hex64,
    Uint,
    Slug,
    HostLabel,
    RepoSegment,
}

impl ReviewVarClass {
    /// The same closed segment vocabulary used by Core and Web matchers.
    #[must_use]
    pub fn matches(self, value: &str) -> bool {
        if value.is_empty() || value.len() > MAX_REVIEW_VAR_BYTES {
            return false;
        }
        match self {
            Self::AlnumDash => value
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'),
            Self::Hex64 => {
                value.len() == 64
                    && value
                        .bytes()
                        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            }
            Self::Uint => value.bytes().all(|b| b.is_ascii_digit()),
            Self::Slug => {
                !value.starts_with('-')
                    && !value.ends_with('-')
                    && !value.contains("--")
                    && Self::AlnumDash.matches(value)
            }
            Self::HostLabel => {
                !value.starts_with('.')
                    && !value.ends_with('.')
                    && !value.contains("..")
                    && value
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b".-".contains(&b))
            }
            Self::RepoSegment => {
                value.len() <= 100
                    && value != "."
                    && value != ".."
                    && value
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum ReviewMatcherSegment {
    Literal {
        value: String,
    },
    Var {
        name: String,
        class: ReviewVarClass,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        prefix: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        suffix: Option<String>,
    },
}

impl ReviewMatcherSegment {
    /// Validate a bounded literal or single variable with optional affixes.
    ///
    /// # Errors
    /// Rejects invalid segment text or variable identifiers.
    pub fn validate(&self) -> Result<()> {
        match self {
            Self::Literal { value } => ensure!(
                !value.is_empty()
                    && value != "."
                    && value != ".."
                    && segment_text(value, MAX_REVIEW_VAR_BYTES),
                "invalid review recognizer literal"
            ),
            Self::Var {
                name,
                prefix,
                suffix,
                ..
            } => {
                ensure!(
                    !name.is_empty()
                        && name.len() <= MAX_NAME_OR_AFFIX_BYTES
                        && name
                            .bytes()
                            .all(|b| { b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' }),
                    "invalid review recognizer variable name"
                );
                ensure!(
                    [prefix.as_deref(), suffix.as_deref()]
                        .into_iter()
                        .flatten()
                        .all(|affix| segment_text(affix, MAX_NAME_OR_AFFIX_BYTES)),
                    "invalid review recognizer affix"
                );
            }
        }
        Ok(())
    }

    /// Match one segment and expose the validated variable value (without
    /// affixes). A literal match yields no variable binding.
    #[must_use]
    pub fn capture<'a>(&'a self, raw: &'a str) -> Option<Option<(&'a str, &'a str)>> {
        match self {
            Self::Literal { value } => (raw == value).then_some(None),
            Self::Var {
                name,
                class,
                prefix,
                suffix,
            } => {
                let value = raw
                    .strip_prefix(prefix.as_deref().unwrap_or(""))?
                    .strip_suffix(suffix.as_deref().unwrap_or(""))?;
                class.matches(value).then_some(Some((name, value)))
            }
        }
    }

    #[must_use]
    pub fn matches(&self, raw: &str) -> bool {
        self.capture(raw).is_some()
    }
}

fn segment_text(value: &str, max: usize) -> bool {
    value.len() <= max && !value.contains('/') && !value.chars().any(char::is_control)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReviewCompanionTokenKind {
    Sha256Hex64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReviewRecognizerSpec {
    pub id: String,
    pub label: String,
    pub kind: ReviewRecognizerKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scheme: Option<String>,
    pub segments: Vec<ReviewMatcherSegment>,
    pub resource_kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub companion_token: Option<ReviewCompanionTokenKind>,
}

impl ReviewRecognizerSpec {
    /// Validate the bounded declarative grammar, independent of its driver.
    ///
    /// # Errors
    /// Rejects invalid identifiers, URI scheme, counts or matcher segments.
    pub fn validate(&self) -> Result<()> {
        crate::validate_id(&self.id, "review recognizer id")?;
        ensure!(
            self.id.len() <= MAX_REVIEW_VAR_BYTES
                && label(&self.label, MAX_REVIEW_VAR_BYTES)
                && !self.resource_kind.is_empty()
                && self.resource_kind.len() <= MAX_REVIEW_VAR_BYTES
                && self.resource_kind.bytes().all(|b| {
                    b.is_ascii_lowercase() || b.is_ascii_digit() || b"_-".contains(&b)
                }),
            "invalid review recognizer presentation"
        );
        if let Some(view_id) = &self.view_id {
            crate::validate_id(view_id, "review recognizer view id")?;
            ensure!(
                view_id.len() <= MAX_REVIEW_VAR_BYTES,
                "review recognizer view id is too long"
            );
        }
        ensure!(
            match self.kind {
                ReviewRecognizerKind::WorkspacePath => self.scheme.is_none(),
                ReviewRecognizerKind::Uri => self.scheme.as_deref().is_some_and(|scheme| {
                    !scheme.is_empty()
                        && scheme.len() <= MAX_NAME_OR_AFFIX_BYTES
                        && scheme.as_bytes()[0].is_ascii_lowercase()
                        && scheme.bytes().all(|b| b.is_ascii_lowercase() || b == b'-')
                }),
            },
            "invalid review recognizer scheme"
        );
        ensure!(
            (1..=MAX_REVIEW_SEGMENTS).contains(&self.segments.len()),
            "invalid review recognizer segment count"
        );
        let mut names = BTreeSet::new();
        for segment in &self.segments {
            segment.validate()?;
            if let ReviewMatcherSegment::Var { name, .. } = segment {
                ensure!(names.insert(name), "duplicate review recognizer variable");
            }
        }
        Ok(())
    }
}

pub(crate) fn validate_recognizers(recognizers: &[ReviewRecognizerSpec]) -> Result<()> {
    ensure!(
        recognizers.len() <= MAX_REVIEW_RECOGNIZERS,
        "too many review recognizers"
    );
    let mut ids = BTreeSet::new();
    for recognizer in recognizers {
        recognizer.validate()?;
        ensure!(ids.insert(&recognizer.id), "duplicate review recognizer id");
    }
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReviewDriverProtocol {
    VascoSpecV1,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReviewApprovalTemplate {
    pub prompt_template: String,
    pub relay_template: String,
}

fn label(value: &str, max: usize) -> bool {
    !value.trim().is_empty() && value.len() <= max && !value.chars().any(char::is_control)
}

fn multiline_text(value: &str, max: usize) -> bool {
    !value.trim().is_empty()
        && value.len() <= max
        && !value.chars().any(|c| c.is_control() && c != '\n')
}

fn placeholders_known(template: &str) -> bool {
    let mut rest = template;
    // Refuse malformed or unknown template delimiters rather than allowing
    // the renderer to interpret a different grammar from the validator.
    while let Some(start) = rest.find(['{', '}']) {
        let tail = &rest[start..];
        let Some(placeholder) = REVIEW_APPROVAL_PLACEHOLDERS
            .iter()
            .find(|placeholder| tail.starts_with(**placeholder))
        else {
            return false;
        };
        rest = &tail[placeholder.len()..];
    }
    true
}

impl ReviewApprovalTemplate {
    /// Validate finite plain-text templates using only the closed placeholders.
    ///
    /// # Errors
    /// Rejects malformed/unknown placeholders and unbounded or control text.
    pub fn validate(&self) -> Result<()> {
        for template in [&self.prompt_template, &self.relay_template] {
            ensure!(
                multiline_text(template, MAX_TEMPLATE_BYTES) && placeholders_known(template),
                "invalid review approval template"
            );
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReviewExtensionContract {
    pub schema_version: u16,
    pub id: String,
    pub version: String,
    pub display_name: String,
    pub description: String,
    pub supported_platforms: Vec<PlatformTarget>,
    pub driver: ReviewDriverProtocol,
    pub recognizers: Vec<ReviewRecognizerSpec>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approval: Option<ReviewApprovalTemplate>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guidance: Option<String>,
}

impl ReviewExtensionContract {
    /// Validate a bounded signed review declaration.
    ///
    /// # Errors
    /// Rejects unsupported schemas, invalid identities and presentation,
    /// malformed recognizers, templates or guidance.
    pub fn validate(&self) -> Result<()> {
        ensure!(
            self.schema_version == REVIEW_EXTENSION_SCHEMA_VERSION,
            "unsupported review extension schema"
        );
        crate::validate_id(&self.id, "review extension id")?;
        crate::validate_version(&self.version, "review extension version")?;
        ensure!(
            label(&self.display_name, 128) && label(&self.description, 512),
            "invalid review extension presentation"
        );
        ensure!(
            (1..=8).contains(&self.supported_platforms.len())
                && self
                    .supported_platforms
                    .iter()
                    .collect::<BTreeSet<_>>()
                    .len()
                    == self.supported_platforms.len(),
            "invalid review extension platform matrix"
        );
        ensure!(
            !self.recognizers.is_empty(),
            "review extension has no recognizers"
        );
        validate_recognizers(&self.recognizers)?;
        ensure!(
            self.recognizers
                .iter()
                .all(|recognizer| recognizer.view_id.is_none()),
            "review extension recognizers cannot bind repository views"
        );
        if let Some(approval) = &self.approval {
            approval.validate()?;
        }
        if let Some(guidance) = &self.guidance {
            ensure!(
                multiline_text(guidance, MAX_GUIDANCE_BYTES),
                "invalid review extension guidance"
            );
        }
        Ok(())
    }
}

pub(crate) fn supports_review_extensions(sdk: &str) -> bool {
    let (major, minor, patch) = REVIEW_EXTENSION_SDK;
    Version::parse(sdk).is_ok_and(|version| version >= Version::new(major, minor, patch))
}

pub(crate) fn validate_manifest(
    manifest: &crate::PluginManifest,
    contract: &ReviewExtensionContract,
) -> Result<()> {
    ensure!(
        contract.id == manifest.id && contract.version == manifest.version,
        "review extension payload identity mismatch"
    );
    ensure!(
        manifest.components.iter().any(|component| {
            component.id == "cowboy.plugin-sdk" && supports_review_extensions(&component.version)
        }),
        "review extensions require Plugin SDK 1.26 or newer"
    );
    contract.validate()
}

#[cfg(test)]
mod tests;
