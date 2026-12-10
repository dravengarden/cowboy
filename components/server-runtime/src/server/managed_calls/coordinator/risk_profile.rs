//! Advisory profile inspection; admission integration is a separate change.
#![allow(dead_code)] // No caller until routing integration.

use crate::machine_control::MachineControl;
use crate::machine_protocol::{RISK_PROFILE_PROTOCOL_VERSION, execution};
use crate::managed_calls::lifecycle::Placement;
use execution::{Category, Class, ProfileStatus, Rule};
use std::collections::BTreeSet;
use std::time::Duration;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(in crate::server::managed_calls) enum Status {
    Present,
    Absent,
    Invalid,
    Unavailable,
}

pub(in crate::server::managed_calls) struct ProfileInspection {
    pub status: Status,
    pub rules: Vec<Rule>,
    pub changed_paths: Vec<String>,
    pub truncated: bool,
}

impl ProfileInspection {
    fn unavailable() -> Self {
        Self {
            status: Status::Unavailable,
            rules: vec![],
            changed_paths: vec![],
            truncated: false,
        }
    }

    pub(in crate::server::managed_calls) fn from_response(response: execution::Response) -> Self {
        let execution::Response::InspectRiskProfile {
            status,
            base,
            head,
            changed_paths,
            truncated,
            ..
        } = response
        else {
            return Self::unavailable();
        };
        Self {
            status: match status {
                ProfileStatus::Present => Status::Present,
                ProfileStatus::Absent => Status::Absent,
                ProfileStatus::Invalid => Status::Invalid,
            },
            rules: base.into_iter().chain(head).flat_map(|p| p.rules).collect(),
            changed_paths,
            truncated,
        }
    }

    pub(in crate::server::managed_calls) fn classify(
        &self,
        paths: &[String],
    ) -> (Option<Class>, Option<Category>, Vec<String>) {
        let mut class = None;
        let mut category = None;
        let mut traits = BTreeSet::new();
        for rule in &self.rules {
            if !rule
                .paths
                .iter()
                .filter_map(|p| globset::Glob::new(p).ok())
                .any(|g| {
                    let matcher = g.compile_matcher();
                    paths.iter().any(|p| matcher.is_match(p))
                })
            {
                continue;
            }
            if class.is_none_or(|c| rule.class > c) {
                class = Some(rule.class);
                category = rule.category;
            }
            traits.extend(rule.traits.iter().cloned());
        }
        (class, category, traits.into_iter().collect())
    }
}

fn supported(protocol: u16) -> bool {
    protocol >= RISK_PROFILE_PROTOCOL_VERSION
}

pub(in crate::server::managed_calls) async fn inspect(
    control: &MachineControl,
    placement: &Placement,
    root: Option<String>,
    base: Option<String>,
) -> ProfileInspection {
    let Some((connection, protocol)) = control.connection_protocol(&placement.machine_id) else {
        return ProfileInspection::unavailable();
    };
    if !supported(protocol) {
        return ProfileInspection::unavailable();
    }
    let request = control.execution_request_bound(
        &connection,
        None,
        execution::Request {
            service_id: placement.service_id.clone(),
            machine_id: placement.machine_id.clone(),
            action: execution::Action::InspectRiskProfile {
                cwd: placement.cwd.clone(),
                root,
                base,
            },
        },
    );
    match tokio::time::timeout(Duration::from_secs(3), request).await {
        Ok(Ok(response)) => ProfileInspection::from_response(response),
        _ => ProfileInspection::unavailable(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn older_machine_unavailable() {
        let control = MachineControl::default();
        let (tx, mut commands) = tokio::sync::mpsc::unbounded_channel();
        let _connection = control.install("hawk".into(), "epoch".into(), false, 71, tx);
        let placement = Placement {
            service_id: "service".into(),
            parent_session_id: "parent".into(),
            parent_revision: "revision".into(),
            machine_id: "hawk".into(),
            workspace_id: "workspace".into(),
            cwd: "/repo".into(),
        };
        assert_eq!(
            inspect(&control, &placement, None, None).await.status,
            Status::Unavailable
        );
        assert!(commands.try_recv().is_err());
    }

    #[test]
    fn stricter_base_and_head() {
        let rule = |class, category, label: &str| Rule {
            paths: vec!["src/**".into()],
            class,
            category,
            traits: vec![label.into()],
        };
        let profile = |rule| {
            Some(execution::Profile {
                schema: 1,
                rules: vec![rule],
            })
        };
        let inspection =
            ProfileInspection::from_response(execution::Response::InspectRiskProfile {
                status: ProfileStatus::Present,
                base: profile(rule(Class::Critical, Some(Category::BlastRadius), "base")),
                head: profile(rule(Class::Routine, None, "head")),
                changed_paths: vec![],
                truncated: false,
                error: None,
            });
        assert_eq!(
            inspection.classify(&["src/nested/file.rs".into()]),
            (
                Some(Class::Critical),
                Some(Category::BlastRadius),
                vec!["base".into(), "head".into()]
            )
        );
        assert_eq!(
            inspection.classify(&["other.rs".into()]),
            (None, None, vec![])
        );
        assert!(!supported(71));
        assert!(supported(72));
    }
}
