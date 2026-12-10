//! The closed Vasco driver derives a change identity and digest from evaluated
//! data. Signed templates supply the wording, never the verification value.

use super::model::{FileResponse, change_dir, change_id, valid_change_id};
use crate::server::pinned_docs::{
    resources::{ApprovalActionKind, ReviewApprovalAction, ReviewDriver},
    valid_doc_id,
};
use cowboy_plugin_sdk::{REVIEW_APPROVAL_PLACEHOLDERS, ReviewVarClass};

pub(in crate::server) fn normalize_change_spec(path: &str) -> Option<(String, String)> {
    if !super::read::clean_path(path) {
        return None;
    }
    let dir = change_dir(path).unwrap_or(path);
    let id = change_id(dir).filter(|id| valid_change_id(id))?;
    let canonical = format!("{dir}/spec.md");
    (path == dir || path == canonical).then(|| (canonical, id.to_owned()))
}

pub(in crate::server) struct VerifiedChange<'a> {
    id: &'a str,
    pub digest: &'a str,
    path: &'a str,
}

impl<'a> VerifiedChange<'a> {
    pub fn from_file(file: &'a FileResponse) -> Option<Self> {
        if file.truncated {
            return None;
        }
        let dir = change_dir(&file.path)?;
        let id = change_id(dir).filter(|id| valid_change_id(id))?;
        let digest = file.digest.as_deref()?;
        (file.path == format!("{dir}/spec.md")
            && file.spec_meta.as_ref()?.get("id")?.as_str() == Some(id)
            && digest
                .strip_prefix("sha256:")
                .is_some_and(|hex| ReviewVarClass::Hex64.matches(hex)))
        .then_some(Self {
            id,
            digest,
            path: &file.path,
        })
    }

    pub fn directive(
        &self,
        driver: &ReviewDriver,
        doc_id: Option<&str>,
        session: Option<&str>,
        title: &str,
        relay: bool,
    ) -> Option<ReviewApprovalAction> {
        let directive = if driver.legacy {
            // M1's directive survives only in the pre-upgrade bridge.
            format!(
                "Approved {} (digest: {}).\nRun `vasco spec approve {} --digest={}`, commit the approval checkpoint, and proceed with implementation.",
                self.path, self.digest, self.id, self.digest,
            )
        } else {
            let templates = driver.approval.as_ref()?;
            templates.validate().ok()?;
            self.interpolate(
                if relay {
                    &templates.relay_template
                } else {
                    &templates.prompt_template
                },
                doc_id,
                session,
                title,
            )?
        };
        Some(ReviewApprovalAction {
            kind: if relay {
                ApprovalActionKind::RelayDirective
            } else {
                ApprovalActionKind::PromptDirective
            },
            summary_label: format!("Approve {}", self.id),
            directive,
            zh_suffix: Some(format!(
                "Reviewed via verified Chinese machine translation of canonical EN digest {}.",
                self.digest
            )),
        })
    }

    fn interpolate(
        &self,
        template: &str,
        doc_id: Option<&str>,
        session: Option<&str>,
        title: &str,
    ) -> Option<String> {
        // Expand once. Invalid or missing variables block only templates that
        // require them. A display title is not shell syntax or another template.
        let mut output = String::new();
        let mut rest = template;
        while let Some(start) = rest.find(['{', '}']) {
            output.push_str(&rest[..start]);
            rest = &rest[start..];
            let placeholder = *REVIEW_APPROVAL_PLACEHOLDERS
                .iter()
                .find(|placeholder| rest.starts_with(**placeholder))?;
            let value = match placeholder {
                "{{change_id}}" => self.id,
                "{{digest}}" => self.digest,
                "{{doc_id}}" => doc_id.filter(|id| valid_doc_id(id))?,
                "{{source_session_id}}" => {
                    session.filter(|id| crate::managed_calls::valid_id(id))?
                }
                "{{title}}" => valid_title(title).then_some(title)?,
                _ => return None,
            };
            output.push_str(value);
            rest = &rest[placeholder.len()..];
        }
        output.push_str(rest);
        Some(output)
    }
}

fn valid_title(title: &str) -> bool {
    !title.trim().is_empty()
        && title.len() <= 256
        && title
            .chars()
            .all(|ch| ch.is_alphanumeric() || matches!(ch, ' ' | '-' | '_' | '.'))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const DIR: &str = "specs/changes/chg-a1b2c3-example";

    #[test]
    fn spec_review_approval_only_accepts_canonical_change_identity_and_digest() {
        let path = format!("{DIR}/spec.md");
        assert_eq!(
            normalize_change_spec(DIR),
            Some((path.clone(), "chg-a1b2c3".into()))
        );
        assert_eq!(normalize_change_spec(&path), normalize_change_spec(DIR));
        for invalid in [
            "specs/changes/chg-a1b2c3-example/spec.ts",
            "specs/changes/chg-a1b2c3-example/notes/spec.md",
            "specs/changes/chg-INVALID-example",
            "specs/changes/chg-abcdef-example/",
        ] {
            assert!(normalize_change_spec(invalid).is_none(), "{invalid}");
        }
        let mut file = FileResponse {
            path,
            digest: Some(format!("sha256:{}", "a".repeat(64))),
            spec_meta: Some(json!({"id":"chg-a1b2c3"})),
            ..Default::default()
        };
        let change = VerifiedChange::from_file(&file).unwrap();
        let values = "{{change_id}} {{digest}} {{doc_id}} {{source_session_id}} {{title}}";
        assert_eq!(
            change.interpolate(
                values,
                Some("doc-0123abcd"),
                Some("sess-review"),
                "Review 42"
            ),
            Some(format!(
                "chg-a1b2c3 {} doc-0123abcd sess-review Review 42",
                change.digest
            )),
        );
        assert!(
            change
                .interpolate(values, None, Some("sess-review"), "Review 42")
                .is_none()
        );
        assert!(
            change
                .interpolate(
                    values,
                    Some("doc-invalid"),
                    Some("sess-review"),
                    "Review 42"
                )
                .is_none()
        );
        assert!(
            change
                .interpolate(
                    values,
                    Some("doc-0123abcd"),
                    Some("bad session"),
                    "Review 42"
                )
                .is_none()
        );
        assert!(
            change
                .interpolate(
                    values,
                    Some("doc-0123abcd"),
                    Some("sess-review"),
                    "{{digest}}"
                )
                .is_none()
        );
        for invalid in ["{{unknown}}", "{{digest}", "{}", "{{title}} }"] {
            assert!(change.interpolate(invalid, None, None, "Title").is_none());
        }
        file.spec_meta = Some(json!({"id":"chg-a1b2c4"}));
        assert!(VerifiedChange::from_file(&file).is_none());
        file.spec_meta = Some(json!({"id":"chg-a1b2c3"}));
        file.digest = Some("sha256:short".into());
        assert!(VerifiedChange::from_file(&file).is_none());
        file.digest = Some(format!("sha256:{}", "a".repeat(64)));
        file.truncated = true;
        assert!(VerifiedChange::from_file(&file).is_none());
    }
}
