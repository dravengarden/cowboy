//! Explicit, snapshot-bound review reuse. Labels carry this opt-in contract so
//! older gateways can transport it without a Machine/worker protocol change.
//! They never grant filesystem access, select an account or authorize a call.

use serde_json::{Value, json};

use super::{Conversation, Purpose, Request, lifecycle::Record};

pub const TASK: &str = "review_task";
pub const BASE: &str = "review_base";
pub const REUSE: &str = "review_reuse";
/// Label value `parent` asks the Controller to queue one completion notice
/// into the parent session instead of the parent polling `calls.wait`.
pub const NOTIFY: &str = "notify";
/// Declared review risk: `routine` or `high`. It orders the effort of the
/// Controller's automatic preset choice; it never authorizes a model.
pub const RISK: &str = "review_risk";

pub const CLASS: &str = "review_class";

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RoutingPaths {
    pub paths: Vec<String>,
}

#[derive(Default, serde::Deserialize, serde::Serialize)]
pub struct RoutingMetadata {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub category: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub paths: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub traits: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub escalated_from: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub escalation_trigger: Option<String>,
}

pub fn valid_paths(paths: &[String]) -> bool {
    paths.len() <= 64 && paths.iter().all(|path| super::relative_file(path))
}

fn role_valid(role: &str) -> bool {
    matches!(
        role,
        "reviewer"
            | "design-reviewer"
            | "analyst"
            | "context-asker"
            | "implementer"
            | "explorer"
            | "ui-designer"
    )
}

fn category_valid(category: &str) -> bool {
    matches!(
        category,
        "security_compromise" | "irreversible_destruction" | "blast_radius"
    )
}

fn trigger_valid(trigger: &str) -> bool {
    matches!(
        trigger,
        "verify_failed_repeat" | "blocked" | "review_conflict" | "low_confidence"
    )
}

fn traits_valid(traits: &[String]) -> bool {
    traits.len() <= 8
        && traits.join(",").len() <= 256
        && traits.iter().all(|value| {
            !value.is_empty()
                && value
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
        })
}

impl RoutingMetadata {
    pub fn validate(&self, risk: Option<&str>, reason: Option<&str>) -> Result<(), &'static str> {
        if self.role.as_deref().is_some_and(|v| !role_valid(v)) {
            return Err("invalid role");
        }
        if self.category.as_deref().is_some_and(|v| !category_valid(v)) {
            return Err("invalid category");
        }
        if self.paths.as_ref().is_some_and(|v| !valid_paths(v)) {
            return Err("invalid paths");
        }
        if self.traits.as_ref().is_some_and(|v| !traits_valid(v)) {
            return Err("invalid traits");
        }
        if self
            .escalated_from
            .as_deref()
            .is_some_and(|v| !super::valid_id(v))
        {
            return Err("invalid escalated_from");
        }
        if self
            .escalation_trigger
            .as_deref()
            .is_some_and(|v| !trigger_valid(v))
        {
            return Err("invalid escalation_trigger");
        }
        if risk.is_some_and(|v| !matches!(v, "routine" | "elevated" | "critical" | "high")) {
            return Err("invalid risk");
        }
        if risk == Some("critical")
            && (self.category.is_none() || reason.is_none_or(|v| v.trim().is_empty()))
        {
            return Err("critical risk requires category and non-empty reason");
        }
        Ok(())
    }

    pub fn labels(&self, risk: Option<&str>) -> std::collections::BTreeMap<&'static str, String> {
        let mut labels = std::collections::BTreeMap::new();
        for (key, value) in [
            ("route_role", &self.role),
            ("review_category", &self.category),
            ("escalated_from", &self.escalated_from),
            ("escalation_trigger", &self.escalation_trigger),
        ] {
            if let Some(value) = value {
                labels.insert(key, value.clone());
            }
        }
        if let Some(traits) = &self.traits {
            labels.insert("route_traits", traits.join(","));
        }
        if let Some(risk) = risk {
            let class = match risk {
                "high" if self.category.is_some() => "critical",
                "high" => "elevated",
                other => other,
            };
            labels.insert(CLASS, class.into());
            labels.insert(
                RISK,
                if matches!(risk, "high" | "critical") {
                    "high"
                } else {
                    "routine"
                }
                .into(),
            );
        }
        labels
    }
}

pub fn valid_routing_labels(labels: &std::collections::BTreeMap<String, String>) -> bool {
    labels.get("route_role").is_none_or(|v| role_valid(v))
        && labels
            .get("review_category")
            .is_none_or(|v| category_valid(v))
        && labels
            .get("escalation_trigger")
            .is_none_or(|v| trigger_valid(v))
        && labels
            .get("escalated_from")
            .is_none_or(|v| super::valid_id(v))
        && labels.get("route_traits").is_none_or(|v| {
            v.is_empty() || traits_valid(&v.split(',').map(str::to_owned).collect::<Vec<_>>())
        })
        && labels
            .get(CLASS)
            .is_none_or(|v| matches!(v.as_str(), "routine" | "elevated" | "critical"))
}

pub fn valid_base(base: &str) -> bool {
    matches!(base.len(), 40 | 64) && base.bytes().all(|byte| byte.is_ascii_hexdigit())
}

pub fn validate(request: &Request) -> bool {
    let labels = &request.labels;
    if labels.get(RISK).is_some_and(|risk| {
        !matches!(risk.as_str(), "routine" | "high")
            || !matches!(request.purpose, Purpose::Review | Purpose::DesignReview)
    }) {
        return false;
    }
    if ![TASK, BASE, REUSE]
        .iter()
        .any(|key| labels.contains_key(*key))
    {
        return true;
    }
    matches!(request.purpose, Purpose::Review | Purpose::DesignReview)
        && request.context.root.is_some()
        && matches!(&request.output, super::OutputFormat::JsonSchema { schema } if *schema == output_schema())
        && labels.get(TASK).is_some_and(|task| super::valid_id(task))
        && labels.get(BASE).is_some_and(|base| valid_base(base))
        && labels
            .get(REUSE)
            .is_some_and(|reuse| matches!(reuse.as_str(), "true" | "false"))
}

/// Standard wrappers use an explicit completeness signal. A native end-turn
/// alone cannot certify a review that was blocked by unavailable evidence.
pub fn output_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "review_complete": {"type":"boolean"},
            "verdict": {"type":"string","enum":["approve","needs-attention","incomplete"]},
            "summary": {"type":"string"},
            "findings": {"type":"array","items":{
                "type":"object",
                "properties":{
                    "severity":{"type":"string","enum":["critical","high","medium","low"]},
                    "title":{"type":"string"},
                    "body":{"type":"string"},
                    "file":{"type":"string"},
                    "line_start":{"type":"integer"},
                    "line_end":{"type":"integer"}
                },
                "required":["severity","title","body","file","line_start","line_end"],
                "additionalProperties":false
            }}
        },
        "required":["review_complete","verdict","summary","findings"],
        "additionalProperties":false
    })
}

pub fn prompt(request: &Request) -> Option<String> {
    let base = request.labels.get(BASE)?;
    let contract = input_contract(base);
    // Wrappers persist the scope in the instruction too: rolling back the
    // Controller must not silently reinterpret an accepted base-bound review.
    Some(
        if request.instruction.ends_with(&contract)
            || request.instruction.ends_with(&input_contract_v1(base))
        {
            request.instruction.clone()
        } else {
            format!("{}\n{contract}", request.instruction)
        },
    )
}

pub fn input_contract(base: &str) -> String {
    format!(
        "Review input contract: compare the current immutable snapshot against base commit {base}. First confirm that commit exists in the snapshot repository; if it does not, stop without reviewing and report review_complete=false and verdict=incomplete naming the missing base. Read files from the current snapshot, not the source checkout. All requirements and evidence must come from this request or the captured files; do not consult mutable external paths or branch refs. Return JSON matching the supplied output schema. Report review_complete=false and verdict=incomplete only when the base commit is missing, the snapshot has no change against it and no files were supplied, or you could not read the changed code. Anything else that is absent never makes the review incomplete — earlier review rounds or findings, call ids, documents or tools the request mentions but did not supply, or checks you cannot run: review what is present, set review_complete=true, name each gap in the summary and return every finding. A completed review may still have findings and verdict=needs-attention."
    )
}

fn input_contract_v1(base: &str) -> String {
    format!(
        "Review input contract: compare the current immutable snapshot against base commit {base}. First confirm that commit exists in the snapshot repository; if it does not, stop without reviewing and report review_complete=false and verdict=incomplete naming the missing base. Read files from the current snapshot, not the source checkout. All requirements and external evidence must be supplied in this request or captured files; do not consult mutable external paths or branch refs. Return JSON matching the supplied output schema. Report review_complete=false and verdict=incomplete only if a required input, such as a referenced requirement, design or file, is missing from this request and the captured files, or you could not read the changed code. This is a static review: project toolchains, installed dependencies and browsers may be unavailable in the snapshot, and a check you cannot execute does not make the review incomplete; name it in the summary instead. A completed review may still have findings and verdict=needs-attention."
    )
}

/// Native conversation history is another mutable input: continued calls are
/// never content-deduplicated. Model/account/generation changes also invalidate
/// reuse. Titles, selection explanations and round display labels do not.
pub fn identity(
    request: &Request,
    record: &Record,
    input_revision: &str,
    account: &crate::provider_account::ProviderAccountId,
    authentication_generation: Option<u64>,
) -> Option<String> {
    if request.labels.get(REUSE).map(String::as_str) != Some("true")
        || !matches!(request.conversation, Conversation::Fresh {})
        || !validate(request)
    {
        return None;
    }
    // Schema 2: results admitted before reviews were bound to a signed
    // reviewer preset on the executed generation never match a new request.
    Some(super::canonical_digest(&json!({
        "schema":2,
        "task":request.labels.get(TASK),
        "base":request.labels.get(BASE),
        "placement":record.placement,
        "root":request.context.root,
        "input_revision":input_revision,
        "purpose":request.purpose,
        "instruction":request.prompt(),
        "output":request.output,
        "provider":record.provider,
        "generation":record.provider_generation_digest,
        "runtime":record.runtime_machine_id,
        "preset":record.preset,
        "account":account,
        "authentication_generation":authentication_generation,
    })))
}

pub fn complete(record: &Record) -> bool {
    record.state == super::lifecycle::State::Completed
        && record.result.as_ref().is_some_and(|result| {
            result.pointer("/structured/review_complete") == Some(&Value::Bool(true))
                && matches!(
                    result
                        .pointer("/structured/verdict")
                        .and_then(Value::as_str),
                    Some("approve" | "needs-attention")
                )
                && result.get("truncated") != Some(&Value::Bool(true))
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request() -> Request {
        Request::parse(&serde_json::to_vec(&json!({
            "schema":1,"request_id":"op","purpose":"review","instruction":"Check the ownership invariant.",
            "context":{"scope":"current-worktree","root":"/tasks/project"},
            "access":"read-only","conversation":{"mode":"fresh"},
            "output":{"format":"json_schema","schema":output_schema()},
            "labels":{"review_task":"task-1","review_base":"a".repeat(40),"review_reuse":"true"}
        })).unwrap()).unwrap()
    }

    #[test]
    fn scoped_review_cannot_bypass_completeness_schema() {
        let mut request = request();
        assert!(request.validate().is_ok());
        request.output = super::super::OutputFormat::Text {};
        assert!(request.validate().is_err());
        request.output = super::super::OutputFormat::JsonSchema {
            schema: json!({"type":"object"}),
        };
        assert!(request.validate().is_err());
    }

    #[test]
    fn declared_risk_is_closed_and_review_only() {
        let mut request = request();
        for (risk, ok) in [("routine", true), ("high", true), ("urgent", false)] {
            request.labels.insert(RISK.into(), risk.into());
            assert_eq!(request.validate().is_ok(), ok, "{risk}");
        }
        request.labels.insert(RISK.into(), "high".into());
        for key in [TASK, BASE, REUSE] {
            request.labels.remove(key);
        }
        request.output = super::super::OutputFormat::Text {};
        assert!(request.validate().is_ok());
        request.purpose = Purpose::Analysis;
        assert!(request.validate().is_err());
    }

    fn record() -> Record {
        serde_json::from_value(json!({
            "schema":1,"call_id":"call-1","request_id":"op","request_digest":"digest",
            "provider":"codex","purpose":"review","access":"read-only","labels":{},
            "placement":{"service_id":"s","parent_session_id":"p","parent_revision":"r",
                "machine_id":"m","workspace_id":"w","cwd":"/workspace"},
            "child_session_id":"child","state":"running","revision":1,
            "created_at_ms":1,"updated_at_ms":1,"preset":"astra",
            "provider_generation_digest":"generation","runtime_machine_id":"runtime"
        }))
        .unwrap()
    }

    #[test]
    fn standard_review_persists_its_exact_scope_without_duplicate_guidance() {
        let mut request = request();
        request.instruction = super::super::review_instruction(
            false,
            "Check persistence.",
            request.labels.get(BASE).map(String::as_str),
        );
        assert_eq!(request.prompt(), request.instruction);
        assert!(
            request
                .instruction
                .ends_with(&input_contract(&"a".repeat(40)))
        );
        assert!(!request.instruction.contains("default branch"));
        assert!(!request.instruction.contains("reply exactly: No findings"));
        assert!(request.instruction.contains(&"a".repeat(40)));
    }

    #[test]
    fn review_prompt_accepts_both_contract_versions_and_defaults_to_v2() {
        let mut request = request();
        let base = request.labels[BASE].clone();
        let original = request.instruction.clone();
        let v2 = input_contract(&base);
        assert_eq!(prompt(&request), Some(format!("{original}\n{v2}")));

        for contract in [input_contract_v1(&base), v2] {
            request.instruction = format!("{original}\n{contract}");
            assert_eq!(
                prompt(&request).as_deref(),
                Some(request.instruction.as_str())
            );
        }
    }

    #[test]
    fn reuse_requires_complete_input_and_ignores_only_display_metadata() {
        let request = request();
        let record = record();
        let account = crate::provider_account::ProviderAccountId::default();
        let original = identity(&request, &record, "snapshot", &account, None).unwrap();
        assert_ne!(
            identity(&request, &record, "snapshot", &account, Some(1)).unwrap(),
            original,
        );
        assert_ne!(
            identity(&request, &record, "snapshot", &account, Some(1)),
            identity(&request, &record, "snapshot", &account, Some(2)),
        );
        let mut renamed = request.clone();
        renamed.request_id = "different-operation".into();
        renamed
            .labels
            .insert("title".into(), "Another title".into());
        renamed.labels.insert("round".into(), "9".into());
        assert_eq!(
            identity(&renamed, &record, "snapshot", &account, None).unwrap(),
            original
        );
        for key in [TASK, BASE, REUSE] {
            let mut missing = request.clone();
            missing.labels.remove(key);
            assert!(!validate(&missing));
            assert!(identity(&missing, &record, "snapshot", &account, None).is_none());
        }
        let mut missing = request.clone();
        missing.context.root = None;
        assert!(!validate(&missing));
        for (key, value) in [(TASK, "other"), (BASE, &"b".repeat(40))] {
            let mut different = request.clone();
            different.labels.insert(key.into(), value.into());
            assert_ne!(
                identity(&different, &record, "snapshot", &account, None).unwrap(),
                original
            );
        }
        let mut different = request.clone();
        different.context.root = Some("/tasks/another".into());
        assert_ne!(
            identity(&different, &record, "snapshot", &account, None).unwrap(),
            original
        );
        different = request.clone();
        different.instruction.push_str(" Check cancellation too.");
        assert_ne!(
            identity(&different, &record, "snapshot", &account, None).unwrap(),
            original
        );
        assert_ne!(
            identity(&request, &record, "changed-snapshot", &account, None).unwrap(),
            original
        );
        let mut changed_model = record.clone();
        changed_model.preset = Some("opus".into());
        assert_ne!(
            identity(&request, &changed_model, "snapshot", &account, None).unwrap(),
            original
        );
        changed_model = record.clone();
        changed_model.placement.parent_session_id = "another-parent".into();
        assert_ne!(
            identity(&request, &changed_model, "snapshot", &account, None).unwrap(),
            original
        );
        different = request.clone();
        different.labels.insert(REUSE.into(), "false".into());
        assert!(identity(&different, &record, "snapshot", &account, None).is_none());
        different = request;
        different.conversation = Conversation::Continue {
            child_session_id: "child".into(),
        };
        assert!(identity(&different, &record, "snapshot", &account, None).is_none());
    }

    #[test]
    fn completion_is_coverage_evidence_not_an_approval() {
        let mut record = record();
        record.state = super::super::lifecycle::State::Completed;
        for verdict in ["approve", "needs-attention"] {
            record.result = Some(json!({"structured":{"review_complete":true,"verdict":verdict}}));
            assert!(complete(&record));
        }
        for result in [
            json!({"text":"No findings."}),
            json!({"structured":{"review_complete":false,"verdict":"approve"}}),
            json!({"structured":{"review_complete":true,"verdict":"incomplete"}}),
            json!({"truncated":true,"structured":{"review_complete":true,"verdict":"approve"}}),
        ] {
            record.result = Some(result);
            assert!(!complete(&record));
        }
        record.result = Some(json!({"structured":{"review_complete":true,"verdict":"approve"}}));
        record.state = super::super::lifecycle::State::Failed;
        assert!(!complete(&record));
    }
}
