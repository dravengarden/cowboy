//! Identifier-only exemplars drawn from the newest matching visible facts.

use std::{collections::HashMap, sync::Arc};

use cowboy::analytical_query::{
    CURSOR_ERROR, MIN_WINDOW_MS, ResolvedTimeRange, TimeRangeLimits, TimeRangeQuery, decode_cursor,
    encode_cursor, filter_hash,
};
use cowboy_plugin_sdk::EvalMetricTerm;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};

use crate::config::schema::EVALS_RAW_RETENTION_DAYS;
use crate::server::{
    AppState, AuthenticatedProductRequest, Extension, HeaderMap, IntoResponse, Query, Response,
    State, Uri, principal_can_see_session_meta,
};
use crate::store::eval_facts::{
    EVAL_DAY_MS, Family, eval_day_start,
    exemplars::{EVAL_EXEMPLAR_SAMPLE_LIMIT, EvalExemplarScan, EvalExemplarSession},
    metric_registry::StratumVocabulary,
};

use super::{
    query::{
        Detail, EVALS_READ, Failure, Filters, Flight, FlightKey, POINT_LIMIT, RawFilters,
        ReadSnapshot, ResolvedQuery, Scope, follow, no_store,
    },
    registry::{self, MetricRegistry, RegistryMetric},
};

const QUERY_ERROR: &str = "expected metric, window or from_ms/to_ms, filters, side, dim and value, cursor, limit or detail";
const SIDE_ERROR: &str = "metric has no denominator term";
const LIMIT_ERROR: &str = "limit must be between 1 and 20";
const STRATUM_ERROR: &str = "pass a declared stratum dim with one valid value";

#[derive(Debug, Clone, Copy, Default, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Side {
    #[default]
    Numerator,
    Denominator,
}

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Params {
    metric: String,
    window: Option<String>,
    from_ms: Option<String>,
    to_ms: Option<String>,
    side: Side,
    dim: Option<String>,
    value: Option<String>,
    cursor: Option<String>,
    limit: Option<usize>,
    detail: Detail,
    provider: Option<String>,
    model: Option<String>,
    execution_mode: Option<String>,
    session_origin: Option<String>,
    account_id: Option<String>,
    machine_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
struct SampleKey {
    digest: [u8; 32],
    session_id: String,
    session_created_at_ms: i64,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Cursor {
    scope: u64,
    filters: u64,
    registry_digest: String,
    complete_through_ms: i64,
    from_ms: i64,
    to_ms: i64,
    after: SampleKey,
}

struct Selection<'a> {
    metric: &'a RegistryMetric,
    term: &'a EvalMetricTerm,
    side: Side,
    stratum: Option<(String, String)>,
    filters: Filters,
    registry: &'a MetricRegistry,
    range: ResolvedTimeRange,
    limit: usize,
    detail: Detail,
    cursor: Option<Cursor>,
    filters_hash: u64,
}

impl Params {
    fn resolve(
        self,
        registry: &MetricRegistry,
        now: i64,
        retention_days: i64,
    ) -> Result<Selection<'_>, Failure> {
        let metric = registry.metric(&self.metric).ok_or("unknown eval metric")?;
        let term = select_term(metric, self.side)?;
        let stratum = resolve_stratum(registry, metric, self.dim, self.value)?;
        let limit = self.limit.unwrap_or(20);
        if !(1..=20).contains(&limit) {
            return Err(LIMIT_ERROR.into());
        }
        let filters = Filters::parse(RawFilters {
            provider: self.provider,
            model: self.model,
            execution_mode: self.execution_mode,
            session_origin: self.session_origin,
            account_id: self.account_id,
            machine_id: self.machine_id,
        })?;
        let filters_hash = filter_hash(&(
            &self.metric,
            self.side,
            &stratum,
            &filters,
            self.detail,
            limit,
        ));
        let cursor: Option<Cursor> = self
            .cursor
            .as_deref()
            .map(|raw| decode_cursor(raw, 2048))
            .transpose()?;
        let time = TimeRangeQuery {
            window: self.window.as_deref(),
            from_ms: self.from_ms.as_deref(),
            to_ms: self.to_ms.as_deref(),
        };
        let limits = TimeRangeLimits {
            min_window_ms: MIN_WINDOW_MS,
            max_window_ms: retention_days.min(90) * EVAL_DAY_MS,
            default_window: "7d",
        };
        let range = if let Some(cursor) = &cursor {
            let Ok(pinned) = time.resolve_pinned(now, cursor.from_ms, cursor.to_ms, limits) else {
                return Err(CURSOR_ERROR.into());
            };
            pinned
        } else {
            time.resolve(now, limits)?
        };
        Ok(Selection {
            metric,
            term,
            side: self.side,
            stratum,
            filters,
            registry,
            range,
            limit,
            detail: self.detail,
            cursor,
            filters_hash,
        })
    }
}

fn select_term(metric: &RegistryMetric, side: Side) -> Result<&EvalMetricTerm, &'static str> {
    match side {
        Side::Numerator => Ok(&metric.declaration.numerator),
        Side::Denominator => metric.declaration.denominator.as_ref().ok_or(SIDE_ERROR),
    }
}

fn resolve_stratum(
    registry: &MetricRegistry,
    metric: &RegistryMetric,
    dim: Option<String>,
    value: Option<String>,
) -> Result<Option<(String, String)>, &'static str> {
    match (dim, value) {
        (None, None) => Ok(None),
        (Some(dim), Some(value)) if metric.declaration.strata.contains(&dim) => {
            let valid = match registry.strata.get(&dim) {
                Some(StratumVocabulary::Closed(values)) => values.contains(value.as_str()),
                Some(StratumVocabulary::Token(_)) => {
                    cowboy::analytical_query::valid_token(&value, 128)
                }
                None => false,
            };
            valid.then_some(Some((dim, value))).ok_or(STRATUM_ERROR)
        }
        _ => Err(STRATUM_ERROR),
    }
}

pub async fn api_evals_exemplars(
    State(state): State<Arc<AppState>>,
    authenticated: Option<Extension<AuthenticatedProductRequest>>,
    headers: HeaderMap,
    uri: Uri,
) -> Response {
    let response = match Scope::authorize(&state, authenticated.map(|auth| auth.0), &headers) {
        Ok(scope) => match read(&state, &scope, &uri).await {
            Ok(bytes) => (
                [(axum::http::header::CONTENT_TYPE, "application/json")],
                bytes,
            )
                .into_response(),
            Err(error) => error.into_response(),
        },
        Err(status) => status.into_response(),
    };
    no_store(response)
}

async fn read(state: &AppState, scope: &Scope, uri: &Uri) -> Result<Vec<u8>, Failure> {
    let store = state.store.as_ref().ok_or(Failure::Unavailable)?;
    if !store.evals_mode().enabled() {
        return Err(Failure::Off);
    }
    let as_of_ms = chrono::Utc::now().timestamp_millis();
    let Ok(Query(params)) = Query::<Params>::try_from_uri(uri) else {
        return Err(QUERY_ERROR.into());
    };
    let registry = registry::snapshot(state);
    let retention = state.service_config.get(&EVALS_RAW_RETENTION_DAYS);
    let selected = params.resolve(&registry, as_of_ms, retention)?;
    let mut snapshot = ReadSnapshot::begin(state, scope).await?;
    let watermark = snapshot.complete_through_ms;
    selected.check_cursor(scope, watermark)?;
    let key = FlightKey {
        scope: (
            Arc::as_ptr(&state.plugin_catalog) as usize,
            scope.fingerprint(),
        ),
        query: filter_hash(&(
            "evals.exemplars",
            selected.filters_hash,
            selected.range.from_ms,
            selected.range.to_ms,
            selected.cursor.as_ref().map(|cursor| &cursor.after),
        )),
        registry_digest: registry.digest.clone(),
        complete_through_ms: watermark,
    };
    let page = match EVALS_READ.join(key) {
        Flight::Lead(leader) => {
            let result = selected
                .sample(state, scope, &mut snapshot, as_of_ms, retention)
                .await;
            leader.publish(result)?
        }
        Flight::Follow(receiver) => {
            let deadline = snapshot.deadline;
            drop(snapshot);
            follow(deadline, receiver).await?
        }
    };
    let resolved = ResolvedQuery {
        window: selected.range.clone(),
        aligned: false,
        tier: "raw",
        filters: &selected.filters,
        detail: selected.detail,
        registry: &registry,
        packs: registry
            .packs
            .get(&selected.metric.pack)
            .into_iter()
            .collect(),
        complete_through_ms: watermark,
    };
    let mut page = (*page).clone();
    page["resolved_query"] = resolved.body(as_of_ms);
    Ok(selected.bounded_bytes(page, scope, watermark))
}

impl Selection<'_> {
    fn check_cursor(&self, scope: &Scope, watermark: i64) -> Result<(), Failure> {
        if let Some(cursor) = &self.cursor
            && (cursor.scope != scope.fingerprint()
                || cursor.registry_digest != self.registry.digest
                || cursor.complete_through_ms != watermark
                || cursor.filters != self.filters_hash)
        {
            return Err(CURSOR_ERROR.into());
        }
        Ok(())
    }

    async fn sample(
        &self,
        state: &AppState,
        scope: &Scope,
        snapshot: &mut ReadSnapshot,
        now: i64,
        retention_days: i64,
    ) -> Result<Value, Failure> {
        let store = state.store.as_ref().ok_or(Failure::Unavailable)?;
        let origins = self.metric.session_origins(&[]);
        let family = Family::parse(&self.term.family).expect("validated metric family");
        let mut visible = HashMap::<String, Option<i64>>::new();
        let sample = store
            .eval_exemplar_sample(
                &mut snapshot.ledger,
                EvalExemplarScan {
                    family,
                    from_ms: self
                        .range
                        .from_ms
                        .max(eval_day_start(now - retention_days * EVAL_DAY_MS)),
                    to_ms: self.range.to_ms,
                    deadline: snapshot.deadline,
                    row_budget: POINT_LIMIT,
                },
                |id, created| match scope {
                    Scope::Admin(_) => true,
                    Scope::Product(principal) => {
                        let current = visible.get(id).copied().unwrap_or_else(|| {
                            let value = state.hub.session_info(id).and_then(|info| {
                                principal_can_see_session_meta(principal, &info.meta)
                                    .then_some(info.meta.created_at_ms)
                                    .flatten()
                            });
                            visible.insert(id.to_owned(), value);
                            value
                        });
                        current == Some(created)
                    }
                },
                |fact| {
                    origins.contains(fact.dimension("session_origin").unwrap_or_default())
                        && self.filters.matches(|dim| fact.dimension(dim))
                        && self
                            .stratum
                            .as_ref()
                            .is_none_or(|(dim, value)| fact.dimension(dim) == Some(value.as_str()))
                        && self.term.conditions.iter().all(|(dim, allowed)| {
                            allowed.iter().any(|value| {
                                let expected = value.as_str().or_else(|| {
                                    value.as_bool().map(|b| if b { "true" } else { "false" })
                                });
                                expected.is_some() && fact.dimension(dim) == expected
                            })
                        })
                        && self.term.count.as_deref().map_or_else(
                            || self.term.sum.iter().flatten().any(|m| fact.has_measure(m)),
                            |m| m == "$facts" || fact.has_measure(m),
                        )
                },
            )
            .await
            .map_err(Failure::storage)?;
        Ok(json!({
            "schema": "matrix.evals.exemplars/v1",
            "sampling": {
                "population": "newest_facts",
                "limit": EVAL_EXEMPLAR_SAMPLE_LIMIT,
                "scanned": sample.scanned,
                "truncated": sample.truncated,
            },
            "sessions": self.order(sample.sessions),
        }))
    }

    fn order(&self, sessions: Vec<EvalExemplarSession>) -> Vec<(SampleKey, EvalExemplarSession)> {
        let mut rows: Vec<_> = sessions
            .into_iter()
            .filter_map(|session| {
                let key = sample_key(&self.registry.digest, &self.metric.declaration.id, &session);
                self.cursor
                    .as_ref()
                    .is_none_or(|cursor| key > cursor.after)
                    .then_some((key, session))
            })
            .collect();
        rows.sort_unstable_by(|(left, _), (right, _)| left.cmp(right));
        rows.truncate(self.limit + 1);
        rows
    }
}

fn sample_key(registry: &str, metric: &str, session: &EvalExemplarSession) -> SampleKey {
    let session_id = &session.session_id;
    let created = session.session_created_at_ms;
    SampleKey {
        digest: Sha256::digest(format!("{registry}|{metric}|{session_id}|{created}")).into(),
        session_id: session_id.clone(),
        session_created_at_ms: created,
    }
}

impl Selection<'_> {
    fn bounded_bytes(&self, mut page: Value, scope: &Scope, watermark: i64) -> Vec<u8> {
        let mut rows: Vec<Value> = page["sessions"]
            .take()
            .as_array_mut()
            .map(std::mem::take)
            .unwrap();
        let mut more = rows.len() > self.limit;
        rows.truncate(self.limit);
        let mut omitted = 0;
        page["resolved_query"]["metric"] = json!(self.metric.declaration.id);
        page["resolved_query"]["side"] = json!(self.side);
        if let Some((dim, value)) = &self.stratum {
            page["resolved_query"]["dim"] = json!(dim);
            page["resolved_query"]["value"] = json!(value);
        }
        loop {
            page["next_cursor"] = json!(rows.last().filter(|_| more).map(|row| {
                encode_cursor(&Cursor {
                    scope: scope.fingerprint(),
                    filters: self.filters_hash,
                    registry_digest: self.registry.digest.clone(),
                    complete_through_ms: watermark,
                    from_ms: self.range.from_ms,
                    to_ms: self.range.to_ms,
                    after: serde_json::from_value(row[0].clone()).expect("sample key"),
                })
            }));
            page["sessions"] = json!(rows.iter().map(|row| &row[1]).collect::<Vec<_>>());
            page["omitted"] = if omitted == 0 {
                json!({})
            } else {
                json!({"sessions": omitted})
            };
            let bytes = serde_json::to_vec(&page).expect("serializable exemplar page");
            if bytes.len() <= self.detail.byte_limit() {
                return bytes;
            }
            if rows.pop().is_none() {
                // Only validated declarations/filters appear in the fixed envelope.
                return serde_json::to_vec(&json!({"error": "evals_response_too_large"})).unwrap();
            }
            omitted += 1;
            more = true;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::server::evals::registry::PackGeneration;

    fn registry() -> MetricRegistry {
        let pack =
            serde_json::from_str(include_str!("../../../../../plugins/evals-tools/pack.json"))
                .unwrap();
        MetricRegistry::build([(
            PackGeneration {
                id: "evals-tools".into(),
                version: "fixture".into(),
                generation_digest: "fixture".into(),
            },
            &pack,
        )])
    }

    #[test]
    fn evals_exemplars_reject_denominator_for_quantiles() {
        let registry = registry();
        let metric = registry.metric("evals-tools/tool_latency_p95").unwrap();
        assert_eq!(select_term(metric, Side::Denominator), Err(SIDE_ERROR));
    }

    #[test]
    fn evals_exemplars_use_a_deterministic_session_incarnation_order() {
        let registry = registry();
        let metric = "evals-tools/tool_latency_p95";
        let session = |id: &str, created| EvalExemplarSession {
            session_id: id.into(),
            session_created_at_ms: created,
            events: 1,
            first_at_ms: 100,
            last_at_ms: 100,
        };
        let first = sample_key(&registry.digest, metric, &session("sess", 1));
        assert_eq!(
            first,
            sample_key(&registry.digest, metric, &session("sess", 1))
        );
        assert_ne!(
            first.digest,
            sample_key(&registry.digest, metric, &session("sess", 2)).digest
        );
    }

    #[tokio::test]
    async fn evals_exemplars_product_operator_only_counts_visible_incarnations() {
        use crate::admin::AdminRole;
        use crate::server::{
            ProductPrincipal, capability_exposure::test_support::OWNER_ID, peer_notices,
        };
        use crate::store::eval_facts::{EvalFact, EvalLane, EvalsMode};

        let fixture = peer_notices::tests::fixture().await;
        let session = fixture.add("exemplar-visibility", "codex", true).await;
        let store = fixture.state.store.as_ref().unwrap();
        store.set_evals_mode(EvalsMode::Monitor);
        let now = chrono::Utc::now().timestamp_millis();
        let created = session.created_at_ms.unwrap();
        let facts = [created, created + 1].map(|incarnation| {
            let mut fact = EvalFact::new(
                Family::ToolCall,
                EvalLane::Projector,
                now - 10,
                &incarnation,
            )
            .unwrap();
            fact.envelope.session_id = Some(session.id.clone());
            fact.envelope.session_created_at_ms = Some(incarnation);
            fact.envelope.session_origin = Some("interactive".into());
            fact.measures.insert("duration_ms".into(), 10);
            fact
        });
        store.insert_eval_facts(&facts).await.unwrap();
        let registry = registry();
        for (user_id, expected) in [(OWNER_ID, 1), ("other-product-owner", 0)] {
            let selected = Params {
                metric: "evals-tools/tool_latency_p95".into(),
                ..Params::default()
            }
            .resolve(&registry, now, 90)
            .unwrap();
            let scope = Scope::Product(ProductPrincipal {
                user_id: user_id.into(),
                username: user_id.into(),
                role: AdminRole::Operator,
            });
            let mut snapshot = ReadSnapshot::begin(&fixture.state, &scope).await.unwrap();
            let payload = selected
                .sample(&fixture.state, &scope, &mut snapshot, now, 90)
                .await
                .unwrap();
            assert_eq!(payload["sampling"]["scanned"], expected);
            assert_eq!(payload["sessions"].as_array().unwrap().len(), expected);
            if expected == 1 {
                assert_eq!(payload["sessions"][0][1]["session_id"], session.id);
                assert_eq!(payload["sessions"][0][1]["session_created_at_ms"], created);
            }
        }
    }
}
