use super::request::{Reference, ResolvedQuery, Window, valid_hex};
use crate::core::Hub;
use crate::logs::storage::diagnostics::{ScanBudget, ScanCoverage, Selector};
use crate::logs::{Entry, SqliteStore};
use crate::observability_overview::PrincipalScope;
use crate::trace_evidence::{LocalTraceScope, TraceSession, owner_hash};
use opentelemetry_proto::tonic::{
    collector::trace::v1::ExportTraceServiceRequest,
    common::v1::{KeyValue, any_value},
};
use prost::Message as _;
use serde::Serialize;
use std::collections::BTreeMap;

const MAX_PROJECTED_BYTES: usize = 128 * 1024;

#[derive(Clone, Debug, Serialize)]
pub(crate) struct SpanRow {
    pub(crate) observed_ms: i64,
    pub(crate) start_ns: Option<String>,
    pub(crate) end_ns: Option<String>,
    pub(crate) duration_ns: Option<String>,
    pub(crate) duration_basis: &'static str,
    pub(crate) clock: &'static str,
    pub(crate) trace_id: String,
    pub(crate) span_id: String,
    pub(crate) parent_span_id: Option<String>,
    pub(crate) stage: &'static str,
    pub(crate) role: &'static str,
    pub(crate) outcome: &'static str,
    pub(crate) machine: Option<String>,
    pub(crate) session_id: Option<String>,
    pub(crate) agent_no: Option<u32>,
    pub(crate) scope: &'static str,
    pub(crate) group: usize,
    pub(crate) evidence_ref: String,
}

struct ScopedSpan {
    row: SpanRow,
    binding: Option<LocalTraceScope>,
}

pub(crate) struct TraceResult {
    pub(crate) rows: Vec<SpanRow>,
    pub(crate) scan: ScanCoverage,
    pub(crate) proof: Vec<TraceSession>,
}

#[derive(Clone, Debug)]
pub(crate) struct Authority {
    product_owner_hash: Option<String>,
}

impl Authority {
    fn new(scope: &PrincipalScope) -> Self {
        Self {
            product_owner_hash: match scope {
                PrincipalScope::All => None,
                PrincipalScope::Product(owner) => Some(owner_hash(owner)),
            },
        }
    }

    pub(crate) fn permits_session(&self, hub: &Hub, session: &TraceSession) -> bool {
        self.product_owner_hash
            .as_deref()
            .is_none_or(|owner| owner == session.owner_hash)
            && hub.retained_trace_session(&session.session_id).as_ref() == Some(session)
    }
}

pub(crate) fn permits_proofs(hub: &Hub, scope: &PrincipalScope, proofs: &[TraceSession]) -> bool {
    let authority = Authority::new(scope);
    proofs
        .iter()
        .all(|proof| authority.permits_session(hub, proof))
}

pub(crate) fn read(
    store: &SqliteStore,
    query: &ResolvedQuery,
    window: Window,
    hub: &Hub,
    scope: &PrincipalScope,
    budget: &mut ScanBudget,
) -> TraceResult {
    let authority = Authority::new(scope);
    let mut anchor = None;
    let trace_id = match &query.reference {
        Some(Reference::Span {
            trace_id,
            record_id,
            observed_ms,
        }) => {
            let scan = store.scan_diagnostics(
                *observed_ms,
                observed_ms.saturating_add(1),
                Selector::Trace {
                    trace_id: Some(trace_id),
                    record_id: Some(record_id),
                },
                budget,
                |entry| {
                    anchor = project(entry, &authority, hub, query);
                    true
                },
            );
            if anchor.is_none() || !scan.complete {
                let mut scan = scan;
                scan.issues.insert("evidence_ref_unavailable");
                return TraceResult {
                    rows: Vec::new(),
                    proof: Vec::new(),
                    scan,
                };
            }
            if query.kind == super::request::Kind::Trace {
                Some(trace_id.as_str())
            } else {
                None
            }
        }
        Some(Reference::Time(_)) if query.kind == super::request::Kind::Trace => {
            let mut scan = ScanCoverage::default();
            scan.issues.insert("span_evidence_reference_required");
            return TraceResult {
                rows: Vec::new(),
                proof: Vec::new(),
                scan,
            };
        }
        _ => query.trace_id.as_deref(),
    };
    let mut spans = Vec::new();
    let mut bytes: usize = 0;
    let mut scan = store.scan_diagnostics(
        window.from_ms,
        window.to_ms,
        Selector::Trace {
            trace_id,
            record_id: None,
        },
        budget,
        |entry| {
            let Some(span) = project(entry, &authority, hub, query) else {
                return true;
            };
            if anchor
                .as_ref()
                .is_some_and(|anchor| !shares_scope(anchor, &span, query.kind))
            {
                return true;
            }
            let len = serde_json::to_vec(&span.row).map_or(MAX_PROJECTED_BYTES, |row| row.len());
            if bytes.saturating_add(len + 512) > MAX_PROJECTED_BYTES {
                return false;
            }
            bytes += len + 512;
            spans.push(span);
            true
        },
    );
    if crate::logs::storage::diagnostics::writer_has_gaps(store, window.from_ms, budget) {
        scan.issues.insert("writer_evidence_incomplete");
    }
    sort_and_group(spans, scan)
}

fn shares_scope(anchor: &ScopedSpan, span: &ScopedSpan, kind: super::request::Kind) -> bool {
    match (&anchor.binding, &span.binding) {
        (Some(anchor), Some(span)) => {
            anchor.session == span.session
                && (kind == super::request::Kind::Around
                    || anchor.correlation_key == span.correlation_key)
        }
        _ => anchor.row.evidence_ref == span.row.evidence_ref,
    }
}

fn sort_and_group(mut spans: Vec<ScopedSpan>, scan: ScanCoverage) -> TraceResult {
    spans.sort_by(|a, b| {
        (b.row.observed_ms, &b.row.evidence_ref).cmp(&(a.row.observed_ms, &a.row.evidence_ref))
    });
    let mut groups = BTreeMap::<(String, String, String, u32, u64), usize>::new();
    let mut proofs = BTreeMap::new();
    let rows = spans
        .into_iter()
        .enumerate()
        .map(|(index, span)| {
            let mut row = span.row;
            row.group = if let Some(binding) = span.binding {
                let session = binding.session;
                let group = *groups
                    .entry((
                        row.trace_id.clone(),
                        binding.correlation_key,
                        session.session_id.clone(),
                        session.agent_no,
                        session.context_generation,
                    ))
                    .or_insert(index + 1);
                proofs.insert(session.session_id.clone(), session);
                group
            } else {
                index + 1
            };
            row
        })
        .collect();
    TraceResult {
        rows,
        scan,
        proof: proofs.into_values().collect(),
    }
}

fn value<'a>(attributes: &'a [KeyValue], key: &str) -> Option<&'a str> {
    let mut values = attributes.iter().filter(|attribute| attribute.key == key);
    let first = values.next()?;
    if values.next().is_some() {
        return None;
    }
    match first.value.as_ref()?.value.as_ref()? {
        any_value::Value::StringValue(value) => Some(value),
        _ => None,
    }
}

fn stage(name: &str) -> Option<(&'static str, &'static str)> {
    Some(match name {
        "cowboy.client.connect" => ("cowboy.client.connect", "client"),
        "cowboy.client.command" => ("cowboy.client.command", "client"),
        "cowboy.client.first_output" => ("cowboy.client.first_output", "client"),
        "cowboy.controller.dispatch" => ("cowboy.controller.dispatch", "controller"),
        "cowboy.controller.queue" => ("cowboy.controller.queue", "controller"),
        "cowboy.controller.delivery" => ("cowboy.controller.delivery", "controller"),
        "cowboy.machine.dispatch" => ("cowboy.machine.dispatch", "machine"),
        "cowboy.worker.queue" => ("cowboy.worker.queue", "worker"),
        "cowboy.worker.prompt" => ("cowboy.worker.prompt", "worker"),
        "cowboy.worker.first_output" => ("cowboy.worker.first_output", "worker"),
        _ => return None,
    })
}

fn hex(bytes: &[u8], length: usize) -> Option<String> {
    (bytes.len() == length && bytes.iter().any(|byte| *byte != 0))
        .then(|| bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

fn project(
    entry: Entry,
    authority: &Authority,
    hub: &Hub,
    query: &ResolvedQuery,
) -> Option<ScopedSpan> {
    let request = ExportTraceServiceRequest::decode(entry.protobuf.as_slice()).ok()?;
    let span = request
        .resource_spans
        .first()?
        .scope_spans
        .first()?
        .spans
        .first()?;
    let (stage, role) = stage(&span.name)?;
    let trust = value(&span.attributes, "cowboy.trust");
    let owner = value(&span.attributes, "cowboy.owner");
    let binding = (trust == Some("runtime"))
        .then(|| {
            value(&span.attributes, crate::trace_evidence::LOCAL_TRACE_SCOPE)
                .filter(|value| value.len() <= 1024)
                .and_then(|value| serde_json::from_str::<LocalTraceScope>(value).ok())
                .filter(|binding| {
                    owner == Some(&binding.session.owner_hash)
                        && valid_hex(&binding.correlation_key, 64)
                        && authority.permits_session(hub, &binding.session)
                })
        })
        .flatten();
    if let Some(product_owner) = authority.product_owner_hash.as_deref()
        && (owner != Some(product_owner)
            || (binding.is_none() && !(trust == Some("client") && role == "client")))
    {
        return None;
    }
    if query.session_id.as_deref().is_some_and(|id| {
        binding
            .as_ref()
            .is_none_or(|binding| binding.session.session_id != id)
    }) || query.role.as_deref().is_some_and(|wanted| wanted != role)
        || !valid_hex(&entry.id, 32)
    {
        return None;
    }
    let trace_id = hex(&span.trace_id, 16)?;
    let span_id = hex(&span.span_id, 8)?;
    let start = (span.start_time_unix_nano > 0).then_some(span.start_time_unix_nano);
    let end = (span.end_time_unix_nano > 0).then_some(span.end_time_unix_nano);
    let duration = match start.zip(end) {
        Some((a, b)) => Some(b.checked_sub(a)?.to_string()),
        None => None,
    };
    let row = SpanRow {
        observed_ms: entry.observed_ms,
        start_ns: start.map(|value| value.to_string()),
        end_ns: end.map(|value| value.to_string()),
        duration_ns: duration,
        duration_basis: if trust == Some("runtime") {
            "monotonic"
        } else {
            "reported"
        },
        clock: if role == "controller" && trust == Some("runtime") {
            "local"
        } else {
            "unaligned"
        },
        evidence_ref: format!("span:{trace_id}:{}:{}", entry.id, entry.observed_ms),
        trace_id,
        span_id,
        parent_span_id: hex(&span.parent_span_id, 8),
        stage,
        role,
        outcome: match value(&span.attributes, "cowboy.outcome") {
            Some("ok") => "ok",
            Some("cancelled") => "cancelled",
            Some("error") => "error",
            _ if span.status.as_ref().is_some_and(|status| status.code == 2) => "error",
            _ => "unknown",
        },
        machine: binding
            .as_ref()
            .and_then(|scope| scope.emitter_machine.clone()),
        session_id: binding
            .as_ref()
            .map(|scope| scope.session.session_id.clone()),
        agent_no: binding.as_ref().map(|scope| scope.session.agent_no),
        scope: if binding.is_some() {
            "session"
        } else {
            "unbound"
        },
        group: 0,
    };
    Some(ScopedSpan { row, binding })
}
